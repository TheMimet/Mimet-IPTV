import type { PlaylistType } from '@iptvnator/playlist/shared/ui';
import { SOURCE_TYPE_ICONS } from '@iptvnator/shared/interfaces';

/**
 * Flat connection-method model: each entry selects one form without nesting.
 */
export interface PlaylistMethodOption {
    value: PlaylistType;
    icon: string;
    labelKey: string;
    subKey: string;
}

/** A large first-step card: the ways most people add a source. */
export interface PlaylistMethodCard extends PlaylistMethodOption {
    titleKey: string;
    descKey: string;
    recommended?: boolean;
}

/** Step 1 picks how to add, step 2 shows only that method's form. */
export type AddPlaylistStep = 'choose' | 'form';

// Order matches the v0.22 mockup left-to-right: URL first (Most common),
// then File, Xtream credentials, Stalker portal, raw text paste. Each
// entry stands on its own — no nested subtypes. Labels are short and
// sentence-cased; the "Add via …" / "Add Xtreme Code" wording from the
// old tab labels is redundant inside a dialog already titled "Add
// playlist".
export const PLAYLIST_METHOD_OPTIONS: PlaylistMethodOption[] = [
    // Mimet: typing long IPTV details is easiest on a phone.
    {
        value: 'phone',
        icon: 'smartphone',
        labelKey: 'HOME.ADD_PLAYLIST.METHOD_PHONE_LABEL',
        subKey: 'HOME.ADD_PLAYLIST.METHOD_PHONE_SUB',
    },
    {
        value: 'url',
        icon: SOURCE_TYPE_ICONS['m3u-url'],
        labelKey: 'HOME.ADD_PLAYLIST.METHOD_URL_LABEL',
        subKey: 'HOME.ADD_PLAYLIST.METHOD_URL_SUB',
    },
    {
        value: 'file',
        icon: SOURCE_TYPE_ICONS['m3u-local'],
        labelKey: 'HOME.ADD_PLAYLIST.METHOD_FILE_LABEL',
        subKey: 'HOME.ADD_PLAYLIST.METHOD_FILE_SUB',
    },
    {
        value: 'xtream',
        icon: SOURCE_TYPE_ICONS.xtream,
        labelKey: 'HOME.ADD_PLAYLIST.METHOD_XTREAM_LABEL',
        subKey: 'HOME.ADD_PLAYLIST.METHOD_XTREAM_SUB',
    },
    {
        value: 'stalker',
        icon: SOURCE_TYPE_ICONS.stalker,
        labelKey: 'WORKSPACE.SHELL.STALKER_PORTAL',
        subKey: 'HOME.ADD_PLAYLIST.METHOD_STALKER_SUB',
    },
    {
        value: 'text',
        icon: SOURCE_TYPE_ICONS['m3u-text'],
        labelKey: 'HOME.ADD_PLAYLIST.METHOD_TEXT_LABEL',
        subKey: 'HOME.ADD_PLAYLIST.METHOD_TEXT_SUB',
    },
    {
        value: 'auto',
        icon: 'auto_awesome',
        labelKey: 'HOME.ADD_PLAYLIST.METHOD_AUTO_LABEL',
        subKey: 'HOME.ADD_PLAYLIST.METHOD_AUTO_SUB',
    },
];

/**
 * Mimet: step 1 leads with the three ways almost every source is added;
 * the rarer methods stay one click away under "Other ways".
 */
export const PLAYLIST_METHOD_CARDS: PlaylistMethodCard[] = (
    [
        ['phone', 'PHONE', true],
        ['xtream', 'XTREAM', false],
        ['url', 'URL', false],
    ] as const
).map(([value, key, recommended]) => ({
    ...PLAYLIST_METHOD_OPTIONS.find((option) => option.value === value)!,
    titleKey: `HOME.ADD_PLAYLIST.CARD_${key}_TITLE`,
    descKey: `HOME.ADD_PLAYLIST.CARD_${key}_DESC`,
    recommended,
}));
export const PLAYLIST_OTHER_METHODS = PLAYLIST_METHOD_OPTIONS.filter(
    (option) => !['phone', 'xtream', 'url'].includes(option.value)
);
