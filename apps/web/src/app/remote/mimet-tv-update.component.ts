import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    inject,
    signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { TranslateModule } from '@ngx-translate/core';
import { postToAndroid } from '@iptvnator/services';

/** What the Android app says about the update (MimetTvUpdate.java). */
export interface TvUpdateState {
    /** `idle`, a step, `done`, or `error:<reason>`. */
    readonly step: string;
    readonly percent: number;
    readonly detail: string;
    readonly version: string;
    /** The TV's key and passphrase are kept from an earlier update. */
    readonly paired: boolean;
    readonly host: string;
}

const STATE_EVENT = 'iptvnator:android-tv';
const IDLE: TvUpdateState = {
    step: 'idle',
    percent: 0,
    detail: '',
    version: '',
    paired: false,
    host: '',
};
const REASONS = [
    'no-tv',
    'no-wifi',
    'key-server',
    'passphrase',
    'pair-again',
    'download',
    'copy',
    'install',
    'connection',
    'no-answer',
];

/**
 * Mimet: updates the LG TV app from the phone with one tap. The first time
 * the TV's Developer Mode app has to show its passphrase; the phone keeps it.
 */
@Component({
    selector: 'app-mimet-tv-update',
    imports: [FormsModule, MatButtonModule, TranslateModule],
    templateUrl: './mimet-tv-update.component.html',
    styleUrl: './mimet-tv-update.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MimetTvUpdateComponent {
    readonly state = signal<TvUpdateState>(IDLE);
    readonly passphrase = signal('');
    readonly address = signal('');

    readonly error = computed(() => {
        const [kind, reason] = this.state().step.split(':');
        if (kind !== 'error') return '';
        return REASONS.includes(reason) ? reason : 'connection';
    });
    readonly done = computed(() => this.state().step === 'done');
    readonly busy = computed(
        () => !this.done() && !this.error() && this.state().step !== 'idle'
    );
    /** The phone has to know the TV's passphrase first. */
    readonly pairing = computed(
        () =>
            !this.state().paired ||
            ['key-server', 'passphrase', 'pair-again'].includes(this.error())
    );
    readonly asksAddress = computed(
        () => this.error() === 'no-tv' || !!this.address()
    );
    readonly measured = computed(() =>
        ['download', 'copy'].includes(this.state().step)
    );
    readonly ready = computed(
        () => !this.busy() && (!this.pairing() || !!this.passphrase().trim())
    );

    constructor() {
        const listen = (event: Event) => {
            const state = (event as CustomEvent<TvUpdateState>).detail;
            this.state.set(state);
            if (state.step === 'done') this.passphrase.set('');
        };
        window.addEventListener(STATE_EVENT, listen);
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener(STATE_EVENT, listen)
        );
        // An update goes on while another page is open.
        postToAndroid('tv', 'state', []);
    }

    /** `MIMET_REMOTE.TV_UPDATE.STEP_...` */
    key(prefix: string, name: string): string {
        return `MIMET_REMOTE.TV_UPDATE.${prefix}_${name.toUpperCase().replace(/-/g, '_')}`;
    }

    update(): void {
        if (!this.ready()) return;
        postToAndroid('tv', 'update', [
            this.pairing() ? this.passphrase().trim() : '',
            this.address().trim(),
        ]);
    }

    forget(): void {
        this.address.set('');
        postToAndroid('tv', 'forget', []);
    }
}
