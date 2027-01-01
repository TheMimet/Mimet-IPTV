import { launch } from '@iptvnator/tv/data-access';

/** Behind the launch screen nothing waits for Home to settle first. */
const LAUNCH_DELAY_MS = 400;

export const soon = (ms: number) =>
    launch.loading ? Math.min(ms, LAUNCH_DELAY_MS) : ms;
