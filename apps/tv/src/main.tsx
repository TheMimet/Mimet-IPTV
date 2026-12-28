import './legacy-runtime';
import { render } from 'preact';
import {
    checkStorageSize,
    launchLogUpload,
    saveLogUpload,
    startLogUpload,
    startTvLog,
} from '@iptvnator/tv/data-access';
import { TvApp } from '@iptvnator/tv/feature';
import { currentTvPlatform } from '@iptvnator/tv/ui';
import { tvPlatformLabels } from '@iptvnator/tv/util';
import { startTurkishUi } from './tr-locale';
import './tokens.css';
import './theme.css';
import './horizontal-rail.css';
import './live-overlay.css';
import './programme-guide.css';
import './grid-guide.css';
import './detail-actions.css';
import './up-next.css';
const root = document.getElementById('app');
if (!root) throw new Error('Missing TV application root');
startTvLog({
    version: __TV_BUILD_INFO__.releaseVersion,
    platform: tvPlatformLabels[currentTvPlatform()],
});
void checkStorageSize();
// {"logs":{"repo","token"}} from the phone turns on log uploads.
const palm = (window as unknown as { PalmSystem?: { launchParams?: string } })
    .PalmSystem;
const keepLogUpload = (params: unknown) => {
    const config = launchLogUpload(params);
    if (config) saveLogUpload(config);
};
keepLogUpload(palm?.launchParams ?? '');
const logs = startLogUpload(__TV_BUILD_INFO__.releaseVersion);
document.addEventListener('webOSRelaunch', (event) => {
    keepLogUpload((event as CustomEvent).detail ?? palm?.launchParams ?? '');
    logs.schedule(0);
});
// Dialogs render in a portal on <body>, outside the app root: translate those too.
startTurkishUi(document.body);
render(<TvApp buildInfo={__TV_BUILD_INFO__} />, root);

import './settings.css';
import './dialog.css';
import './about.css';
import './focus.css';
import './live-tools.css';
import './mimet-extras.css';
import './mimet-together.css';
import './netflix.css';
import './legacy.css';
