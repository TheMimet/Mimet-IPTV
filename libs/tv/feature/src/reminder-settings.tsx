import { useEffect, useState } from 'preact/hooks';
import {
    reminderClock,
    toggleReminder,
} from '@iptvnator/shared/interfaces';
import { onRemindersChange, remindersChanged, tvReminders } from './use-reminders';
import type { TvModel } from './use-tv';

const day = (value: number) =>
    new Date(value).toLocaleDateString([], {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
    });

/** Mimet: Settings › Hatırlatıcılar, the reminders set on any device. */
export function ReminderSettings({ tv }: { tv: TvModel }) {
    const [, setRevision] = useState(0);
    useEffect(() => onRemindersChange(() => setRevision((n) => n + 1)), []);
    const list = tvReminders();
    return (
        <>
            <h2>Hatırlatıcılar</h2>
            <p class="muted">
                Canlı TV’de bir kanalın programına gir, başlamamış bir yayını
                seç ve “Hatırlat”a bas. Başlamadan 5 dakika önce, uygulama
                açıksa ekrana bildirim gelir. Telefonda ve PC’de kurduğun
                hatırlatıcılar da burada görünür.
            </p>
            {!list.length ? (
                <p class="muted">Kurulu hatırlatıcı yok.</p>
            ) : (
                <div class="hidden-list">
                    {list.map((reminder) => (
                        <button
                            key={`${reminder.channelId}.${reminder.start}`}
                            data-focus={`reminder-${reminder.channelId}-${reminder.start}`}
                            onClick={() => {
                                toggleReminder(
                                    window.localStorage,
                                    reminder,
                                    Date.now()
                                );
                                remindersChanged();
                                tv.setError('');
                            }}
                        >
                            <span class="reminder-mark" aria-hidden="true">●</span>{' '}
                            {day(reminder.start)} {reminderClock(reminder.start)}{' '}
                            · {reminder.channelName} · {reminder.title}
                            <small>OK: sil</small>
                        </button>
                    ))}
                </div>
            )}
        </>
    );
}
