import type { DashboardFavoriteItem } from '@iptvnator/workspace/dashboard/data-access';
import type { CinemaCard } from './cinema/cinema-card.model';
import { channelEntry, widgetEntry } from './mimet-android-widget';

describe('phone widget entries', () => {
    const card: CinemaCard = {
        id: 'continue:series:p:5',
        title: 'Örnek Dizi',
        imageUrl: null,
        meta: 'Dizi',
        rating: null,
        progress: 40,
        link: ['/workspace', 'xtreams', 'p', 'series', '1', '5'],
        state: { opened: 'details' },
    };

    it('goes on playing where a card can', () => {
        expect(widgetEntry(card)).toMatchObject({
            detail: 'Dizi',
            link: card.link,
            state: card.state,
        });
        const playLink = [...card.link];
        const playState = { resume: true };
        expect(
            widgetEntry({ ...card, badge: 'Yeni bölüm', playLink, playState })
        ).toMatchObject({
            detail: 'Yeni bölüm',
            link: playLink,
            state: playState,
        });
    });

    it('opens and plays a channel', () => {
        expect(
            channelEntry({
                id: '1',
                xtream_id: '101',
                playlist_id: 'p',
                title: 'Kanal 1',
                type: 'live',
            } as unknown as DashboardFavoriteItem)
        ).toMatchObject({
            link: ['/workspace', 'xtreams', 'p', 'live'],
            state: {
                openXtreamLiveItemId: 101,
                openXtreamLiveTitle: 'Kanal 1',
            },
        });
    });
});
