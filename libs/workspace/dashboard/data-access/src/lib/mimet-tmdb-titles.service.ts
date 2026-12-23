import { Injectable, inject } from '@angular/core';
import { TmdbApiService, TmdbRuntimeService } from '@iptvnator/services';
import {
    searchAwaitedTitles,
    seriesCalendarFacts,
    type AwaitedTitle,
} from '@iptvnator/shared/tmdb';
import {
    cleanTitleForSearch,
    extractYear,
    type CalendarFacts,
} from '@iptvnator/shared/interfaces';

/** Mimet: TMDB lookups of "Beklediklerim" and "Dizi takvimi". */
@Injectable({ providedIn: 'root' })
export class MimetTmdbTitlesService {
    private readonly api = inject(TmdbApiService);
    private readonly runtime = inject(TmdbRuntimeService);

    get enabled(): boolean {
        return this.runtime.isEnabled();
    }

    get appLanguage(): string {
        return this.runtime.appLanguage() || 'tr';
    }

    search(query: string): Promise<AwaitedTitle[]> {
        return searchAwaitedTitles(
            this.api,
            query,
            this.runtime.language(),
            this.runtime.apiKey()
        );
    }

    calendar(
        playlistId: string,
        series: { id: string; name: string }
    ): Promise<CalendarFacts> {
        return seriesCalendarFacts(
            this.api,
            {
                key: `${playlistId}:${series.id}`,
                title: cleanTitleForSearch(series.name) || series.name,
                year: extractYear(null, series.name),
            },
            this.runtime.language(),
            this.runtime.apiKey(),
            window.localStorage
        );
    }
}
