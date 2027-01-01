import { useEffect, useRef, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import {
    applySubtitleSize,
    onTrackPreferences,
    audioChoices,
    currentAudio,
    loadTrackPreferences,
    oneConnection,
    preparedTracks,
    readFileTracks,
    sameLanguage,
    saveTrackPreferences,
    selectAudio,
    selectText,
    textChoices,
    type FileTracks,
    type TrackChoice,
} from '@iptvnator/tv/data-access';
import type { Media } from '@iptvnator/tv/util';
import { whenPlaying } from './when-playing';

/** The film plays this long before its track names are read. */
const STEADY_MS = 1500;

export interface MediaTracksModel {
    audio: TrackChoice[];
    text: TrackChoice[];
    audioIndex: number;
    /** Index into `text`, or -1 when subtitles are off. */
    textIndex: number;
    cycleAudio: () => void;
    cycleText: () => void;
    /** Picks one track by its place in `audio` (phone remote). */
    pickAudio: (position: number) => void;
    /** Picks one subtitle by its place in `text`, -1 turns them off. */
    pickText: (position: number) => void;
}

/**
 * The playing title's tracks for the phone remote, which lives outside the
 * player view; `changed` runs when the lists or the choices change.
 */
export const playerTracks: {
    current?: MediaTracksModel;
    changed?: () => void;
} = {};

/**
 * Audio and subtitle choices of the playing title. The viewer's last chosen
 * languages are applied to each new title when it offers them.
 */
export function useMediaTracks(
    video: RefObject<HTMLVideoElement>,
    playing: Media | undefined,
    url: string | undefined
): MediaTracksModel {
    const [file, setFile] = useState<FileTracks>();
    const [revision, setRevision] = useState(0);
    const [textIndex, setTextIndex] = useState(-1);
    /** Audio picked over Luna, which the engine's list does not report. */
    const [lunaAudio, setLunaAudio] = useState(0);
    const applied = useRef('');
    const key = playing && url ? `${playing.id}\n${url}` : '';

    useEffect(() => {
        setFile(undefined);
        setTextIndex(-1);
        setLunaAudio(0);
        applied.current = '';
        if (!key || !url || playing?.kind === 'live') return;
        const controller = new AbortController();
        const element = video.current;
        if (!element) return;
        // Read before the film opened, or not at all: see prepareTracks.
        if (oneConnection(playing?.sourceId ?? '')) {
            setFile(preparedTracks(url));
            return;
        }
        const cancel = whenPlaying(element, STEADY_MS, () => {
            readFileTracks(url, controller.signal).then((tracks) => {
                if (!controller.signal.aborted) setFile(tracks);
            });
        });
        return () => {
            cancel();
            controller.abort();
        };
    }, [key]);

    useEffect(() => {
        const element = video.current;
        if (!element) return;
        const changed = () => setRevision((value) => value + 1);
        const events = ['loadedmetadata', 'playing'];
        events.forEach((name) => element.addEventListener(name, changed));
        const lists = [
            (element as unknown as { audioTracks?: EventTarget }).audioTracks,
            element.textTracks as unknown as EventTarget | undefined,
        ];
        lists.forEach((list) => {
            if (list && list.addEventListener) {
                list.addEventListener('addtrack', changed);
                list.addEventListener('change', changed);
            }
        });
        return () => {
            events.forEach((name) =>
                element.removeEventListener(name, changed)
            );
            lists.forEach((list) => {
                if (list && list.removeEventListener) {
                    list.removeEventListener('addtrack', changed);
                    list.removeEventListener('change', changed);
                }
            });
        };
    }, [video.current]);

    const element = video.current;
    const audio = element && key ? audioChoices(element, file) : [];
    const text = element && key ? textChoices(element, file) : [];
    const viaLuna = audio[0]?.via === 'luna';
    const audioIndex = viaLuna
        ? Math.min(lunaAudio, audio.length - 1)
        : element
          ? currentAudio(element)
          : 0;

    // Subtitle size: now, at each title, and when another device changes it.
    useEffect(() => {
        const apply = () =>
            applySubtitleSize(video.current, loadTrackPreferences().size);
        apply();
        return onTrackPreferences(apply);
    }, [key, file]);

    // Preferred languages, once per title after its tracks are known.
    useEffect(() => {
        if (!element || !key || element.readyState < 1) return;
        const ready = `${key}\n${audio.length}\n${text.length}\n${file ? 1 : 0}`;
        if (applied.current === ready) return;
        applied.current = ready;
        const preferences = loadTrackPreferences();
        if (preferences.audio && audio.length > 1) {
            const match = audio.find((choice) =>
                sameLanguage(choice.language, preferences.audio ?? '')
            );
            if (match && match.index !== audioIndex) {
                if (match.via === 'luna') setLunaAudio(audio.indexOf(match));
                void selectAudio(element, match);
            }
        }
        if (preferences.text && preferences.text !== 'off' && text.length) {
            const match = text.findIndex((choice) =>
                sameLanguage(choice.language, preferences.text ?? '')
            );
            if (match >= 0) {
                setTextIndex(match);
                void selectText(element, text[match], text);
            }
        }
    }, [key, audio.length, text.length, file, revision]);

    const pickAudio = (position: number) => {
        const next = audio[position];
        if (!element || !next) return;
        if (next.via === 'luna') setLunaAudio(position);
        saveTrackPreferences({ audio: next.language || undefined });
        void selectAudio(element, next).then(() =>
            setRevision((value) => value + 1)
        );
        setRevision((value) => value + 1);
    };
    const pickText = (position: number) => {
        if (!element || !text.length) return;
        const next = position >= 0 && position < text.length ? position : -1;
        setTextIndex(next);
        const choice = next >= 0 ? text[next] : undefined;
        saveTrackPreferences({
            text: choice ? choice.language || undefined : 'off',
        });
        void selectText(element, choice, text);
    };
    const shownText = textIndex < text.length ? textIndex : -1;
    const fingerprint = `${key}|${audio.map((a) => a.label).join(',')}|${audioIndex}|${text.length}|${shownText}`;
    useEffect(() => {
        if (playerTracks.changed) playerTracks.changed();
    }, [fingerprint]);
    useEffect(
        () => () => {
            playerTracks.current = undefined;
        },
        []
    );
    const model: MediaTracksModel = {
        audio,
        text,
        audioIndex,
        textIndex: shownText,
        cycleAudio: () => {
            if (audio.length < 2) return;
            pickAudio((audioIndex + 1) % audio.length);
        },
        // Off → first → … → last → Off
        cycleText: () =>
            pickText(textIndex + 1 >= text.length ? -1 : textIndex + 1),
        pickAudio,
        pickText,
    };
    playerTracks.current = model;
    return model;
}
