import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    computed,
    inject,
    signal,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    isAndroidApp,
    listenOnAndroid,
    MimetRemoteLinkService,
    PlaylistsService,
    spokenSearch,
} from '@iptvnator/services';
import { MimetTvUpdateComponent } from './mimet-tv-update.component';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import type { RemoteCommand, RemoteItem } from '@iptvnator/shared/interfaces';

const MAX_CHANNELS = 60;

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
    imports: [
        FormsModule,
        MatButtonModule,
        MatIconModule,
        MimetTvUpdateComponent,
        TranslateModule,
    ],
    templateUrl: './mimet-remote.component.html',
    styleUrl: './mimet-remote.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MimetRemoteComponent {
    readonly link = inject(MimetRemoteLinkService);
    readonly state = this.link.state;
    readonly status = this.link.status;
    /** Only the phone app can reach the TV itself. */
    readonly android = isAndroidApp();
    readonly query = signal('');
    readonly searchKind = signal<'movie' | 'series'>('movie');
    /** Why the last voice search heard nothing; a translation key. */
    readonly voiceError = signal('');
    private readonly translate = inject(TranslateService);
    /** Ticks once a second so the time bar moves between TV reports. */
    private readonly now = signal(Date.now());

    /** Favorite channels of this device, to open on the TV with one tap. */
    readonly channels = signal<RemoteItem[]>([]);
    private readonly playlists = inject(PlaylistsService);
    private readonly dataSource = inject(XTREAM_DATA_SOURCE);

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
    readonly durationText = computed(() => clock(this.state()?.duration ?? 0));

    constructor() {
        void this.link.connect();
        void this.loadChannels().catch(() => undefined);
        const timer = setInterval(() => this.now.set(Date.now()), 1000);
        inject(DestroyRef).onDestroy(() => {
            clearInterval(timer);
            this.link.disconnect();
        });
    }

    send(command: RemoteCommand): void {
        void this.link.send(command);
    }

    /** The remote pairs by the first Xtream source; its favorites count. */
    private async loadChannels(): Promise<void> {
        const playlists = await firstValueFrom(
            this.playlists.getAllPlaylists()
        );
        const source = playlists.find((p) => p.serverUrl && !p.macAddress);
        if (!source) return;
        const rows = await this.dataSource.getFavorites(source._id, false);
        this.channels.set(
            rows
                .filter((row) => row.type === 'live')
                .slice(0, MAX_CHANNELS)
                .map((row) => ({
                    kind: 'live' as const,
                    id: String(row.xtream_id),
                    title: row.title || row.name || '',
                    poster: row.poster_url || row.stream_icon || undefined,
                }))
        );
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
        const share = Math.min(
            1,
            Math.max(0, (event.clientX - rect.left) / rect.width)
        );
        this.send({ c: 'seekTo', to: Math.round(share * duration) });
    }

    /** Speech goes straight to the TV; the field shows what was heard. */
    async speak(): Promise<void> {
        this.voiceError.set('');
        const { text, error } = await listenOnAndroid(
            this.translate.currentLang || 'tr',
            this.translate.instant('MIMET_REMOTE.VOICE_PROMPT')
        );
        const { q, kind } = spokenSearch(text);
        if (!q) {
            if (error !== 'cancelled')
                this.voiceError.set(
                    `MIMET_REMOTE.VOICE_${(error || 'empty').toUpperCase()}`
                );
            return;
        }
        if (kind) this.searchKind.set(kind);
        this.query.set(q);
        this.search();
    }

    search(): void {
        const q = this.query().trim();
        if (q) this.send({ c: 'search', q, kind: this.searchKind() });
    }
}
