import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { TmdbApiService, TmdbRuntimeService } from '@iptvnator/services';
import { MimetSearchPeopleComponent } from './mimet-search-people.component';

describe('MimetSearchPeopleComponent', () => {
    const searchPerson = jest.fn();
    const enabled = signal(true);
    const states: string[] = [];
    let fixture: ComponentFixture<MimetSearchPeopleComponent>;

    const type = async (term: string, noTitles = false) => {
        fixture.componentRef.setInput('term', term);
        fixture.componentRef.setInput('noTitles', noTitles);
        fixture.detectChanges();
        await new Promise((done) => setTimeout(done));
        fixture.detectChanges();
    };
    const element = () => fixture.nativeElement as HTMLElement;

    beforeEach(() => {
        searchPerson
            .mockReset()
            .mockImplementation(async (name: string) => [
                { id: 7, name, popularity: 1, known_for: [{ title: 'Film' }] },
            ]);
        enabled.set(true);
        states.length = 0;
        TestBed.configureTestingModule({
            imports: [MimetSearchPeopleComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                { provide: TmdbApiService, useValue: { searchPerson } },
                {
                    provide: TmdbRuntimeService,
                    useValue: {
                        isEnabled: () => enabled(),
                        apiKey: () => 'k',
                        language: () => 'tr-TR',
                    },
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        playlists: signal([
                            { _id: 'm3u' },
                            { _id: 'x1', serverUrl: 'http://a.test' },
                            { _id: 'x2', serverUrl: 'http://b.test' },
                        ]),
                        resolvedPlaylistId: signal('x2'),
                    },
                },
            ],
        });
        fixture = TestBed.createComponent(MimetSearchPeopleComponent);
        fixture.componentInstance.stateChange.subscribe((s) => states.push(s));
    });

    it('shows the person and opens their page in the current source', async () => {
        const navigate = jest
            .spyOn(TestBed.inject(Router), 'navigate')
            .mockResolvedValue(true);
        await type('florence pugh');

        const button = element().querySelector<HTMLElement>('.person');
        expect(button?.textContent).toContain('florence pugh');
        expect(states).toEqual(['searching', 'found']);
        button?.click();
        expect(navigate).toHaveBeenCalledWith([
            '/workspace/xtreams',
            'x2',
            'actor',
            7,
        ]);
    });

    it('drops the answer of an older name', async () => {
        let late: (rows: unknown[]) => void = () => undefined;
        searchPerson.mockReturnValueOnce(new Promise((r) => (late = r)));
        fixture.componentRef.setInput('term', 'older name');
        fixture.detectChanges();
        await type('newer name');
        late([{ id: 9, name: 'older name', known_for: [{ title: 'F' }] }]);
        await type('newer name');

        expect(element().textContent).toContain('newer name');
        expect(element().textContent).not.toContain('older name');
    });

    it('asks nothing without a key and says so only when no title fits', async () => {
        enabled.set(false);
        await type('someone', false);
        expect(element().querySelector('.people__hint')).toBeNull();
        await type('someone', true);
        expect(element().querySelector('.people__hint')).not.toBeNull();
        expect(searchPerson).not.toHaveBeenCalled();
    });

    it('treats a failed lookup as nobody found', async () => {
        searchPerson.mockRejectedValue(new Error('offline'));
        await type('nobody here');
        expect(states).toEqual(['searching', 'none']);
    });
});
