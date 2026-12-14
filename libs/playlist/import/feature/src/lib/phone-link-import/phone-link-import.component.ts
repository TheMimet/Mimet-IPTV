import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    inject,
    output,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import QRCode from 'qrcode';
import {
    formatPhoneLinkCode,
    newPhoneLinkCode,
    PHONE_LINK_PAGE,
    PHONE_LINK_TTL_MS,
    phoneLinkKeys,
    PhoneLinkKeys,
    PhoneLinkSource,
    phoneLinkUrl,
    pollPhoneLink,
    publishPhoneLink,
    sourceFromMessages,
} from '@iptvnator/shared/interfaces';
import type { UrlXtreamSuggestion } from '../url-upload/url-xtream-suggestion';

/** The public relay allows about one request every 5 s per device. */
const POLL_MS = 5000;

export function phoneLinkCandidate(
    source: PhoneLinkSource
): UrlXtreamSuggestion {
    return source.provider === 'xtream'
        ? {
              kind: 'xtream',
              confidence: 'high',
              suggestedTitle: source.name,
              serverUrl: source.url,
              username: source.username,
              password: source.password,
          }
        : {
              kind: 'm3u-url',
              confidence: 'high',
              suggestedTitle: source.name,
              url: source.url,
          };
}

/**
 * Mimet: shows a QR code and a short code; the details typed on the phone
 * page arrive sealed through the public relay and prefill the matching form.
 */
@Component({
    selector: 'app-phone-link-import',
    imports: [MatButtonModule, MatIcon, TranslatePipe],
    templateUrl: './phone-link-import.component.html',
    styleUrl: './phone-link-import.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PhoneLinkImportComponent {
    readonly received = output<UrlXtreamSuggestion>();

    readonly address = PHONE_LINK_PAGE.replace(/^https:\/\//, '');
    readonly code = signal('');
    readonly link = signal('');
    readonly qr = signal('');
    readonly remaining = signal(0);
    readonly state = signal<'waiting' | 'expired' | 'error'>('waiting');

    private keys?: PhoneLinkKeys;
    private since = '';
    private expiresAt = 0;
    private timer?: ReturnType<typeof setTimeout>;
    private clock?: ReturnType<typeof setInterval>;
    private destroyed = false;

    constructor() {
        inject(DestroyRef).onDestroy(() => {
            this.destroyed = true;
            this.stop();
        });
        void this.renew();
    }

    async renew(): Promise<void> {
        this.stop();
        const code = newPhoneLinkCode();
        this.keys = phoneLinkKeys(code);
        this.since = `${Math.ceil(PHONE_LINK_TTL_MS / 60000)}m`;
        this.expiresAt = Date.now() + PHONE_LINK_TTL_MS;
        this.code.set(formatPhoneLinkCode(code));
        this.link.set(phoneLinkUrl(code));
        this.state.set('waiting');
        this.tick();
        this.clock = setInterval(() => this.tick(), 1000);
        this.timer = setTimeout(() => void this.poll(), 1500);
        try {
            this.qr.set(
                await QRCode.toDataURL(phoneLinkUrl(code), {
                    width: 240,
                    margin: 2,
                    errorCorrectionLevel: 'M',
                })
            );
        } catch {
            this.qr.set('');
        }
    }

    private tick(): void {
        const seconds = Math.max(
            0,
            Math.ceil((this.expiresAt - Date.now()) / 1000)
        );
        this.remaining.set(seconds);
        if (!seconds) {
            this.state.set('expired');
            this.stop();
        }
    }

    private stop(): void {
        clearTimeout(this.timer);
        clearInterval(this.clock);
    }

    private async poll(): Promise<void> {
        const keys = this.keys;
        if (!keys || this.destroyed || this.state() === 'expired') return;
        try {
            const messages = await pollPhoneLink(keys.topic, this.since);
            if (keys !== this.keys || this.destroyed) return;
            if (messages.length) this.since = messages[messages.length - 1].id;
            if (this.state() === 'error') this.state.set('waiting');
            const source = sourceFromMessages(keys, messages);
            if (source) {
                this.stop();
                void publishPhoneLink(keys.ackTopic, 'received').catch(
                    () => undefined
                );
                this.received.emit(phoneLinkCandidate(source));
                return;
            }
        } catch {
            if (keys === this.keys) this.state.set('error');
        }
        if (keys === this.keys && !this.destroyed)
            this.timer = setTimeout(() => void this.poll(), POLL_MS);
    }

    minutes(): string {
        const seconds = this.remaining();
        return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    }
}
