import { inject, NgZone } from '@angular/core';
import { Router } from '@angular/router';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util/tokens';
import {
    ANDROID_OPEN_EVENT,
    androidWidgetPage,
    postToAndroid,
    setAndroidDownloadResume,
} from '@iptvnator/services';
import {
    onMimetListsChanged,
    readReminders,
    type ProgramReminder,
} from '@iptvnator/shared/interfaces';
import { MimetReminderAlerts } from './mimet-reminder-alerts';

declare global {
    interface Window {
        iptvnatorAndroidOpen?: string;
    }
}

const CHANNEL_PAGE = '/workspace/reminder';

/** The address a reminder's notification carries. */
export function reminderAddress(reminder: ProgramReminder): string {
    const query = new URLSearchParams({
        c: reminder.channelId,
        n: reminder.channelName,
        p: reminder.place ?? '',
    });
    return `${CHANNEL_PAGE}?${query}`;
}

/** The channel of a reminder's address, or null for an ordinary page. */
export function reminderChannel(address: string) {
    const url = new URL(address, 'http://app');
    if (url.pathname !== CHANNEL_PAGE) return null;
    const channelId = url.searchParams.get('c') ?? '';
    return {
        channelId,
        channelName: url.searchParams.get('n') ?? '',
        place: url.searchParams.get('p') || undefined,
    };
}

/** A film left near its end starts over. */
export const resumeSeconds = (
    position: { positionSeconds: number; durationSeconds?: number } | null
): number =>
    !position ||
    (position.durationSeconds &&
        position.positionSeconds > position.durationSeconds * 0.95)
        ? 0
        : position.positionSeconds;

/**
 * Mimet: the web half of the Android app's notifications and downloads.
 * Hands the reminders over, so Android can tell about them while the app
 * is closed, and opens the page a tapped notification
 * or the home screen widget asks for.
 */
export class MimetAndroidAlerts {
    private readonly router = inject(Router);
    private readonly zone = inject(NgZone);
    private readonly positions = inject(PORTAL_PLAYBACK_POSITIONS);

    start(window: Window, reminders: MimetReminderAlerts): void {
        setAndroidDownloadResume(async (item) =>
            item.contentType === 'catchup'
                ? 0
                : resumeSeconds(
                      await this.positions.getPlaybackPosition(
                          item.playlistId,
                          item.xtreamId,
                          item.contentType
                      )
                  )
        );
        const send = () =>
            postToAndroid(
                'reminders',
                readReminders(window.localStorage, Date.now()).map(
                    (reminder) => ({
                        id: `${reminder.channelId}.${reminder.start}`,
                        start: reminder.start,
                        title: reminder.title,
                        channel: reminder.channelName,
                        open: reminderAddress(reminder),
                    })
                )
            );
        send();
        onMimetListsChanged((name) => name === 'reminders' && send());
        const open = (address: unknown) => {
            window.iptvnatorAndroidOpen = undefined;
            if (typeof address !== 'string') return;
            const channel = reminderChannel(address);
            const page = androidWidgetPage(window.localStorage, address);
            this.zone.run(() => {
                if (page)
                    void this.router.navigate(page.link, {
                        state: page.state,
                    });
                else if (channel) void reminders.open(channel);
                else void this.router.navigateByUrl(address);
            });
        };
        window.addEventListener(ANDROID_OPEN_EVENT, (event) =>
            open((event as CustomEvent).detail)
        );
        // Tapped before this listened.
        open(window.iptvnatorAndroidOpen);
    }
}
