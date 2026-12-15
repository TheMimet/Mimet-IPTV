import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    computed,
    inject,
    signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslateModule } from '@ngx-translate/core';
import { MimetRemoteLinkService } from '@iptvnator/services';
import type { RemoteCommand } from '@iptvnator/shared/interfaces';

function clock(seconds: number): string {
    const total = Math.max(0, Math.floor(seconds));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = String(total % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/**
 * Mimet: "TV kumandası". Pause, seek, dub and subtitle, and search on the
 * TV app of the same Xtream account, from the phone or the PC.
 */
@Component({
    selector: 'app-mimet-remote',
    imports: [FormsModule, MatButtonModule, MatIconModule, TranslateModule],
    templateUrl: './mimet-remote.component.html',
    styleUrl: './mimet-remote.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MimetRemoteComponent {
    readonly link = inject(MimetRemoteLinkService);
    readonly state = this.link.state;
    readonly status = this.link.status;
    readonly query = signal('');
    readonly searchKind = signal<'movie' | 'series'>('movie');
    /** Ticks once a second so the time bar moves between TV reports. */
    private readonly now = signal(Date.now());

    readonly playing = computed(() => this.state()?.playing ?? null);
    readonly live = computed(() => this.playing()?.kind === 'live');
    readonly position = computed(() => {
        const state = this.state();
        if (!state) return 0;
        const moved = state.paused
            ? 0
            : (this.now() - this.link.stateAt()) / 1000;
        const at = state.position + Math.max(0, moved);
        return state.duration ? Math.min(at, state.duration) : at;
    });
    readonly progress = computed(() => {
        const duration = this.state()?.duration ?? 0;
        return duration ? (this.position() / duration) * 100 : 0;
    });
    readonly positionText = computed(() => clock(this.position()));
    readonly durationText = computed(() =>
        clock(this.state()?.duration ?? 0)
    );

    constructor() {
        void this.link.connect();
        const timer = setInterval(() => this.now.set(Date.now()), 1000);
        inject(DestroyRef).onDestroy(() => {
            clearInterval(timer);
            this.link.disconnect();
        });
    }

    send(command: RemoteCommand): void {
        void this.link.send(command);
    }

    retry(): void {
        this.link.disconnect();
        void this.link.connect();
    }

    /** Tap on the time bar: jump there. */
    seekFromBar(event: MouseEvent): void {
        const duration = this.state()?.duration ?? 0;
        const bar = event.currentTarget as HTMLElement;
        if (!duration || !bar) return;
        const rect = bar.getBoundingClientRect();
        const share = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
        this.send({ c: 'seekTo', to: Math.round(share * duration) });
    }

    search(): void {
        const q = this.query().trim();
        if (q) this.send({ c: 'search', q, kind: this.searchKind() });
    }
}
