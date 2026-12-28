import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { PlaylistsService } from '@iptvnator/services';
import { toggleTeam } from '@iptvnator/shared/interfaces';
import { MimetMatchesService } from '@iptvnator/workspace/dashboard/data-access';
import { MimetTeamAlerts } from './mimet-team-alerts';

describe('MimetTeamAlerts', () => {
    const load = jest.fn(async () => undefined);

    function create(): MimetTeamAlerts {
        TestBed.configureTestingModule({
            providers: [
                MimetTeamAlerts,
                {
                    provide: PlaylistsService,
                    useValue: {
                        getAllPlaylists: () =>
                            of([
                                { _id: 'm3u' },
                                { _id: 'x1', serverUrl: 'http://ornek.test' },
                            ]),
                    },
                },
                { provide: MimetMatchesService, useValue: { load } },
            ],
        });
        return TestBed.inject(MimetTeamAlerts);
    }

    beforeEach(() => {
        jest.useFakeTimers();
        localStorage.clear();
        load.mockClear();
    });
    afterEach(() => jest.useRealTimers());

    it('asks the provider nothing without a team', async () => {
        await create().look();
        expect(load).not.toHaveBeenCalled();
    });

    it('reads the guide of the Xtream source for a followed team', async () => {
        toggleTeam(localStorage, 'Galatasaray');
        await create().look();
        expect(load).toHaveBeenCalledWith(
            'x1',
            expect.anything(),
            expect.anything()
        );
    });
});
