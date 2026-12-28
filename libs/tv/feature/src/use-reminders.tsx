import { useEffect, useRef, useState } from 'preact/hooks';
import {
    hasReminder,
    nextReminderDelay,
    readReminders,
    reminderClock,
    reminderLead,
    takeDueReminders,
    toggleReminder,
    type ProgramReminder,
} from '@iptvnator/shared/interfaces';
import { focusKey, restoreFocus } from '@iptvnator/tv/ui';
import { tvMediaFor, type Media, type Program } from '@iptvnator/tv/util';
import { tvLog } from '@iptvnator/tv/data-access';
import type { TvModel } from './use-tv';

/**
 * Mimet: programme reminders on the TV. The guide's "Hatırlat" saves one
 * (shared with the PC and phone by the watch sync); five minutes before the
 * start a card offers to switch to the channel. Only while the app is open:
 * webOS offers apps no background alarms.
 */
const listeners: (() => void)[] = [];
export function onRemindersChange(listener: () => void) {
    listeners.push(listener);
    return () => {
        const index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
    };
}
export function remindersChanged() {
    listeners.slice().forEach((listener) => listener());
}

export function tvReminders(): ProgramReminder[] {
    return readReminders(window.localStorage, Date.now());
}

export function reminderFor(
    channel: Media,
    program: Pick<Program, 'title' | 'start' | 'end'>
): ProgramReminder {
    const reminder: ProgramReminder = {
        channelId: channel.providerId,
        channelName: channel.title,
        title: program.title,
        start: program.start,
        end: program.end,
    };
    if (channel.poster) reminder.logo = channel.poster;
    return reminder;
}

/** For the programme guide: is one set, and set or clear it. */
export function useGuideReminders(channel: Media | undefined) {
    const [, setRevision] = useState(0);
    useEffect(() => onRemindersChange(() => setRevision((n) => n + 1)), []);
    if (!channel || channel.kind !== 'live' || !channel.providerId)
        return undefined;
    return {
        can: (p: Program) => p.start > Date.now(),
        has: (p: Program) =>
            hasReminder(tvReminders(), channel.providerId, p.start),
        toggle: (p: Program) => {
            const on = toggleReminder(
                window.localStorage,
                reminderFor(channel, p),
                Date.now()
            );
            tvLog().info('reminder', on ? 'Reminder set' : 'Reminder removed');
            remindersChanged();
            return on;
        },
    };
}

const AUTO_CLOSE_MS = 90_000;

export function useReminderAlerts(tv: TvModel) {
    const [due, setDue] = useState<ProgramReminder | null>(null);
    const origin = useRef('');
    const latest = useRef(tv);
    latest.current = tv;
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const check = () => {
            const found = takeDueReminders(window.localStorage, Date.now());
            if (found.length) {
                tvLog().info('reminder', 'Reminder due');
                origin.current = focusKey();
                setDue(found[found.length - 1]);
                restoreFocus('reminder-watch');
            }
            schedule();
        };
        const schedule = () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(
                check,
                nextReminderDelay(window.localStorage, Date.now())
            );
        };
        schedule();
        const off = onRemindersChange(schedule);
        return () => {
            off();
            if (timer) clearTimeout(timer);
        };
    }, []);
    useEffect(() => {
        if (!due) return;
        const timer = setTimeout(() => setDue(null), AUTO_CLOSE_MS);
        return () => clearTimeout(timer);
    }, [due]);
    const close = () => {
        setDue(null);
        if (origin.current) restoreFocus(origin.current);
    };
    const watch = () => {
        const reminder = due;
        setDue(null);
        const current = latest.current;
        const source = current.data.sources.find(
            (s) => s.id === current.data.activeId
        );
        if (!reminder || !source) return;
        const media = tvMediaFor(source, {
            kind: 'live',
            id: reminder.channelId,
            title: reminder.channelName,
            poster: reminder.logo,
        });
        if (media) void current.play(media, '', 'nav:live');
    };
    return { due, close, watch };
}

export function ReminderCard({
    alerts,
}: {
    alerts: ReturnType<typeof useReminderAlerts>;
}) {
    const due = alerts.due;
    if (!due) return null;
    return (
        <div class="reminder-card" role="alertdialog" aria-label="Hatırlatıcı">
            <span class="reminder-bell" aria-hidden="true" />
            <div>
                <small>
                    {due.channelName} · {reminderClock(due.start)} ·{' '}
                    {reminderLead(due, Date.now())}
                </small>
                <strong>{due.title}</strong>
            </div>
            <button
                class="primary"
                data-focus="reminder-watch"
                onClick={alerts.watch}
            >
                ▶ Kanala geç
            </button>
            <button data-focus="reminder-close" onClick={alerts.close}>
                Kapat
            </button>
        </div>
    );
}
