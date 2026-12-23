import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    type FoundPerson,
    knownPeople,
    PEOPLE_MIN_LENGTH,
    searchPeople,
    TmdbApiService,
    TmdbRuntimeService,
} from '@iptvnator/services';

/** What the results page needs to know before it says "nothing found". */
export type PeopleSearchState = 'searching' | 'found' | 'none';

/**
 * Mimet: the actors and directors of the typed name above the search
 * results. A click opens the person's page in the current source, where the
 * titles that can be watched come first.
 */
@Component({
    selector: 'app-mimet-search-people',
    imports: [MatButtonModule, RouterLink, TranslatePipe],
    templateUrl: './mimet-search-people.component.html',
    styleUrl: './mimet-search-people.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MimetSearchPeopleComponent {
    private readonly router = inject(Router);
    private readonly api = inject(TmdbApiService);
    private readonly tmdb = inject(TmdbRuntimeService);
    private readonly context = inject(PlaylistContextFacade);

    readonly term = input('');
    /** The title search found nothing: only then is a missing key worth a line. */
    readonly noTitles = input(false);
    readonly stateChange = output<PeopleSearchState>();

    readonly people = signal<readonly FoundPerson[]>([]);

    /** The person page lives in an Xtream source: the current one, else the first. */
    private readonly sourceId = computed(() => {
        const xtream = this.context
            .playlists()
            .filter((playlist) => playlist.serverUrl);
        const current = this.context.resolvedPlaylistId();
        return (xtream.find((p) => p._id === current) ?? xtream[0])?._id;
    });
    private readonly longEnough = computed(
        () => this.term().trim().length >= PEOPLE_MIN_LENGTH
    );
    readonly needsKey = computed(
        () =>
            this.noTitles() &&
            this.longEnough() &&
            !!this.sourceId() &&
            !this.tmdb.isEnabled()
    );

    constructor() {
        effect((onCleanup) => {
            const term = this.term().trim();
            if (
                !this.longEnough() ||
                !this.sourceId() ||
                !this.tmdb.isEnabled()
            ) {
                this.show([]);
                return;
            }
            const language = this.tmdb.language();
            const known = knownPeople(term, language);
            if (known) {
                this.show(known);
                return;
            }
            let stale = false;
            onCleanup(() => (stale = true));
            this.people.set([]);
            this.stateChange.emit('searching');
            searchPeople(this.api, term, language, this.tmdb.apiKey())
                .catch(() => [])
                .then((people) => {
                    if (!stale) this.show(people);
                });
        });
    }

    open(person: FoundPerson): void {
        const sourceId = this.sourceId();
        if (!sourceId) return;
        void this.router.navigate([
            '/workspace/xtreams',
            sourceId,
            'actor',
            person.id,
        ]);
    }

    private show(people: readonly FoundPerson[]): void {
        this.people.set(people);
        this.stateChange.emit(people.length ? 'found' : 'none');
    }
}
