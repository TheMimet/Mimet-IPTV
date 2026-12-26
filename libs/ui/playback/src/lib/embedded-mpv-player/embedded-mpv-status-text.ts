import {
    EMBEDDED_MPV_OPEN_FAILED_ERROR,
    type EmbeddedMpvReconnectInfo,
} from '@iptvnator/shared/interfaces';
import type { TranslateService } from '@ngx-translate/core';

/** What a viewer reads while the main process retries a stream. */
export function embeddedMpvReconnectText(
    reconnect: EmbeddedMpvReconnectInfo,
    translate: TranslateService
): string {
    return translate.instant(
        reconnect.opening
            ? 'EMBEDDED_MPV.PLAYER.OPENING_RETRY'
            : 'EMBEDDED_MPV.PLAYER.RECONNECTING',
        { attempt: reconnect.attempt, maxAttempts: reconnect.maxAttempts }
    );
}

/** What a viewer reads for a session error. */
export function embeddedMpvErrorText(
    error: string | undefined,
    translate: TranslateService
): string {
    if (error === EMBEDDED_MPV_OPEN_FAILED_ERROR) {
        return translate.instant('EMBEDDED_MPV.PLAYER.OPEN_FAILED');
    }
    return error || translate.instant('EMBEDDED_MPV.PLAYER.PLAYBACK_FAILED');
}
