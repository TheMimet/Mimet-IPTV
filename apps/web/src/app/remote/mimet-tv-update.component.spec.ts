import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    MimetTvUpdateComponent,
    type TvUpdateState,
} from './mimet-tv-update.component';

describe('TV update from the phone', () => {
    let sent: unknown[][];
    const say = (state: Partial<TvUpdateState>) => {
        window.dispatchEvent(
            new CustomEvent('iptvnator:android-tv', {
                detail: {
                    step: 'idle',
                    percent: 0,
                    detail: '',
                    version: '',
                    paired: false,
                    host: '',
                    ...state,
                },
            })
        );
        TestBed.tick();
    };

    beforeEach(() => {
        sent = [];
        Object.assign(window, {
            TvShell: {
                postMessage: (message: string) =>
                    sent.push(JSON.parse(message)),
            },
        });
    });

    afterEach(() => {
        delete (window as { TvShell?: unknown }).TvShell;
    });

    function create() {
        TestBed.configureTestingModule({
            imports: [MimetTvUpdateComponent, TranslateModule.forRoot()],
        });
        const fixture = TestBed.createComponent(MimetTvUpdateComponent);
        fixture.detectChanges();
        return {
            component: fixture.componentInstance,
            page: fixture.nativeElement as HTMLElement,
        };
    }

    it('asks for the passphrase once', () => {
        const { component, page } = create();
        expect(sent).toEqual([['mimet.tv', 'state', []]]);
        component.update();
        expect(sent).toHaveLength(1);
        component.passphrase.set(' AB12CD ');
        component.update();
        expect(sent[1]).toEqual(['mimet.tv', 'update', ['AB12CD', '']]);

        say({ step: 'copy', percent: 40, paired: true });
        expect(page.querySelector('progress')?.getAttribute('value')).toBe(
            '40'
        );
        expect(page.querySelector('button')).toBeNull();

        say({ step: 'done', version: '1.2.3', paired: true });
        expect(page.querySelector('input')).toBeNull();
        component.update();
        expect(sent[2]).toEqual(['mimet.tv', 'update', ['', '']]);
    });

    it('offers what helps after a failure', () => {
        const { component, page } = create();
        say({ step: 'error:no-tv', paired: true });
        expect(page.querySelector('input[name=address]')).not.toBeNull();
        expect(page.querySelector('input[name=passphrase]')).toBeNull();
        say({ step: 'error:pair-again', paired: false });
        expect(page.querySelector('input[name=passphrase]')).not.toBeNull();
        say({ step: 'error:something-new', paired: true });
        expect(component.error()).toBe('connection');
    });
});
