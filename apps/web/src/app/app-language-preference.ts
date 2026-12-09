import { Language, normalizeAppLanguage } from '@iptvnator/shared/interfaces';

export const PREFERRED_LANGUAGE_STORAGE_KEY = 'iptvnator:preferred-language';

/** Read the saved hint before IndexedDB settings are available. */
export function getInitialLanguage(): Language {
    try {
        const saved = localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY);
        // Mimet-IPTV: Turkish until the user picks another language.
        return saved ? normalizeAppLanguage(saved) : Language.TURKISH;
    } catch {
        return Language.TURKISH;
    }
}

/** Mirror saved UI choices for the next cold start, including legacy aliases. */
export function rememberLanguage(language: Language): void {
    try {
        localStorage.setItem(PREFERRED_LANGUAGE_STORAGE_KEY, language);
    } catch {
        // Quota and privacy modes must not prevent a language switch.
    }
}
