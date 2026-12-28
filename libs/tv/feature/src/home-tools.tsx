import { useState } from 'preact/hooks';
import type { Media } from '@iptvnator/tv/util';
import { CalendarDialog } from './calendar-dialog';
import type { HomeRow } from './home-rows';
import { pickSurprise } from './home-surprise';
import { MatchesDialog } from './matches-dialog';
import { PickDialog } from './pick-dialog';
import type { HomeFeature } from './use-home-feature';
import { useTeamMatches } from './use-team-matches';
import { useWishAlerts, WishCard } from './use-wish-alerts';
import { WishesDialog } from './wishes-dialog';
import type { NavigationOrigin } from './use-route-history';
import type { TvModel } from './use-tv';

type Tool = 'pick' | 'matches' | 'calendar' | 'wishes';

/**
 * Mimet: the buttons beside "Ne izlesem?" on Home and what they open. Each
 * dialog reads its data only once opened, so Home itself stays as light as
 * before.
 */
export function useHomeTools(
    tv: TvModel,
    actions: {
        open: (item: Media, origin?: NavigationOrigin) => void;
        play: (item: Media, origin?: NavigationOrigin) => void;
    },
    feature: HomeFeature,
    rows: HomeRow[],
    blocked: boolean
) {
    const [tool, setTool] = useState<Tool>();
    const alerts = useWishAlerts(tv, blocked || !!tool);
    useTeamMatches(tv, blocked || !!tool);
    const shown = tv.route.view === 'home' && !tv.fullscreen ? tool : undefined;
    const close = () => setTool(undefined);
    // Back on Home, the focus belongs on the button that opened the dialog.
    const origin = (): NavigationOrigin => ({
        focus: tool === 'pick' ? 'hero-surprise' : `hero-${tool}`,
        scroll: 0,
    });
    const open = (item: Media) => {
        close();
        actions.open(item, origin());
    };
    const button = (key: Tool, label: string) => ({
        key,
        label,
        run: () => setTool(key),
    });
    return {
        surprise: () => setTool('pick'),
        tools: tv.data.sources.length
            ? [
                  button('matches', 'Bugünkü maçlar'),
                  button('calendar', 'Dizi takvimi'),
                  button('wishes', 'Beklediklerim'),
              ]
            : [],
        dialog: (
            <>
                {shown === 'pick' ? (
                    <PickDialog
                        tv={tv}
                        close={close}
                        open={open}
                        random={(signal) =>
                            pickSurprise(
                                tv.guideClient,
                                rows,
                                tv.home,
                                feature.history.reduce<string[]>(
                                    (ids, p) =>
                                        ids.concat(
                                            p.item.id,
                                            p.item.parentId ?? ''
                                        ),
                                    []
                                ),
                                signal
                            )
                        }
                    />
                ) : shown === 'matches' ? (
                    <MatchesDialog
                        tv={tv}
                        close={close}
                        watch={(channel) => {
                            close();
                            actions.play(channel, origin());
                        }}
                    />
                ) : shown === 'calendar' ? (
                    <CalendarDialog tv={tv} close={close} open={open} />
                ) : shown === 'wishes' ? (
                    <WishesDialog tv={tv} close={close} open={open} />
                ) : null}
                <WishCard alerts={alerts} open={(item) => actions.open(item)} />
            </>
        ),
    };
}
