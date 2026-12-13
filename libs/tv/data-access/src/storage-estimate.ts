/**
 * The space this app uses and may use, in bytes. Chromium 53 (webOS 4) has
 * no navigator.storage, only the older webkitTemporaryStorage.
 */
export function storageEstimate(): Promise<
    { usage: number; quota: number } | undefined
> {
    const modern = (
        navigator as unknown as {
            storage?: {
                estimate?: () => Promise<{ usage?: number; quota?: number }>;
            };
        }
    ).storage;
    if (modern?.estimate)
        return modern
            .estimate()
            .then((e) =>
                e.quota ? { usage: e.usage ?? 0, quota: e.quota } : undefined
            )
            .catch(() => undefined);
    const legacy = (
        navigator as unknown as {
            webkitTemporaryStorage?: {
                queryUsageAndQuota: (
                    done: (usage: number, quota: number) => void,
                    failed: () => void
                ) => void;
            };
        }
    ).webkitTemporaryStorage;
    if (!legacy) return Promise.resolve(undefined);
    return new Promise((resolve) => {
        try {
            legacy.queryUsageAndQuota(
                (usage, quota) => resolve(quota ? { usage, quota } : undefined),
                () => resolve(undefined)
            );
        } catch {
            resolve(undefined);
        }
    });
}
