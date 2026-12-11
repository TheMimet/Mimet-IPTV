import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import {
    PortalRailLink,
    PortalRailSection,
} from '@iptvnator/portal/shared/util';
import {
    PROFILE_SWITCHER,
    type ServerConnectionState,
    ServerStorageStatusService,
} from '@iptvnator/services';
import { WorkspaceShellRailLinksComponent } from '../workspace-shell-rail-links/workspace-shell-rail-links.component';

@Component({
    selector: 'app-workspace-shell-rail',
    imports: [
        MatIcon,
        MatMenu,
        MatMenuItem,
        MatMenuTrigger,
        MatTooltip,
        RouterLink,
        RouterLinkActive,
        TranslatePipe,
        WorkspaceShellRailLinksComponent,
    ],
    templateUrl: './workspace-shell-rail.component.html',
    styleUrl: './workspace-shell-rail.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceShellRailComponent {
    readonly isMacOS = input(false);
    readonly workspaceLinks = input<PortalRailLink[]>([]);
    readonly primaryContextLinks = input<PortalRailLink[]>([]);
    readonly secondaryContextLinks = input<PortalRailLink[]>([]);
    readonly selectedSection = input<
        PortalRailSection | string | null | undefined
    >(null);
    readonly railProviderClass = input('rail-context-region');
    readonly isSettingsRoute = input(false);

    /** Self-hosted server storage: hidden while `inactive`. */
    readonly serverState = inject(ServerStorageStatusService).state;
    /** The household profile switcher; the app provides it, other hosts have none. */
    readonly switcher = inject(PROFILE_SWITCHER);
    /**
     * The portal's Movies, Series and Live links. Pages outside a portal
     * (home, settings) keep the last portal's links so the bar stays put.
     */
    private readonly phoneSections = computed<PhoneNavLink[]>(
        () => {
            const current = PHONE_SECTIONS.map(([section, label, icon]) => {
                const link = this.primaryContextLinks().find(
                    (item) => item.section === section
                );
                return link ? { ...link, icon, label } : null;
            }).filter((link): link is PhoneNavLink => link !== null);
            if (current.length > 0) this.lastPhoneSections = current;
            return current.length > 0 ? current : this.lastPhoneSections;
        }
    );
    private lastPhoneSections: PhoneNavLink[] = [];

    /**
     * Mimet phone bottom bar: Home plus the portal's Movies, Series and Live
     * (or Favorites and History outside a portal); everything else sits in
     * the "More" menu.
     */
    readonly phoneLinks = computed<PhoneNavLink[]>(() => {
        const workspace = this.workspaceLinks();
        const home = workspace.find((link) => link.icon === 'home');
        const sections = this.phoneSections();
        const shown: PhoneNavLink[] = home
            ? [{ ...home, label: 'MIMET_HOME.RAIL' }]
            : [];
        if (sections.length > 0) return [...shown, ...sections.slice(0, 3)];
        for (const [path, label] of PHONE_FALLBACK) {
            const link = workspace.find((item) => item.path[0] === path);
            if (link) shown.push({ ...link, label });
        }
        return shown;
    });
    readonly phoneMoreLinks = computed<PortalRailLink[]>(() => {
        const shown = new Set(
            this.phoneLinks().map((link) => link.path.join('/'))
        );
        return [
            ...this.workspaceLinks(),
            ...this.primaryContextLinks(),
            ...this.secondaryContextLinks(),
        ].filter((link) => !shown.has(link.path.join('/')));
    });
    readonly serverIcon = computed(() => SERVER_ICONS[this.serverState()]);
    readonly serverLabelKey = computed(
        () => SERVER_LABEL_KEYS[this.serverState()]
    );
}

type PhoneNavLink = PortalRailLink & { label: string };

const PHONE_SECTIONS: readonly (readonly [PortalRailSection, string, string])[] = [
    ['vod', 'MIMET_HOME.MOVIES', 'movie'],
    ['series', 'MIMET_HOME.SERIES', 'video_library'],
    ['live', 'MIMET_HOME.LIVE', 'live_tv'],
    ['itv', 'MIMET_HOME.LIVE', 'live_tv'],
];

const PHONE_FALLBACK: readonly (readonly [string, string])[] = [
    ['/workspace/global-favorites', 'MIMET_HOME.NAV_FAVORITES'],
    ['/workspace/global-recent', 'MIMET_HOME.NAV_RECENT'],
];

const SERVER_ICONS: Record<ServerConnectionState, string> = {
    inactive: 'dns',
    online: 'dns',
    offline: 'cloud_off',
    unauthorized: 'lock',
};

const SERVER_LABEL_KEYS: Record<ServerConnectionState, string> = {
    inactive: 'SERVER_STORAGE.STATUS_ONLINE',
    online: 'SERVER_STORAGE.STATUS_ONLINE',
    offline: 'SERVER_STORAGE.STATUS_OFFLINE',
    unauthorized: 'SERVER_STORAGE.STATUS_UNAUTHORIZED',
};
