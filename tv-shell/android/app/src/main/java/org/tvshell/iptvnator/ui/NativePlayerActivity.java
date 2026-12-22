package org.tvshell.iptvnator.ui;

import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.ImageButton;

import androidx.annotation.OptIn;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.ForwardingSimpleBasePlayer;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.Log;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.analytics.PlaybackStats;
import androidx.media3.exoplayer.analytics.PlaybackStatsListener;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.UnrecognizedInputFormatException;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;
import androidx.media3.session.MediaSession;
import androidx.media3.session.SessionCommands;

import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;

import org.tvshell.iptvnator.Prefs;
import org.tvshell.iptvnator.R;
import org.tvshell.iptvnator.mimet.MimetDownloads;

import java.io.File;
import java.util.UUID;
import java.lang.ref.WeakReference;

import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;

@OptIn(markerClass = UnstableApi.class)
public final class NativePlayerActivity extends Activity {
    private static WeakReference<NativePlayerActivity> current = new WeakReference<>(null);
    private static String checkpointId;
    private static Intent pausedCheckpoint;
    private ExoPlayer player;
    private MediaSession mediaSession;
    private NativePlayerView view;
    private NativePlayerControls controls;
    private NativePlayerPip pip;
    private NativePlayerListen listen;
    private NativePlayerGestures gestures;
    private NativePlayerEpisode episode;
    /** The person asked for the next episode; the web app starts it. */
    private boolean nextRequested;
    /** Playback went on while the activity was paused (small window). */
    private boolean keptPlaying;
    /** Shown in the small window; closing that ends the playback. */
    private boolean small;
    private ImageButton muteButton;
    private float nativeVolume;
    private float audibleVolume;
    private PlaybackStatsListener stats;
    private HttpUrl stream;
    /** Mimet: a downloaded film on this phone; the stream address is then only a name. */
    private String file;
    private volatile boolean retryNeedsFreshLink;
    private OkHttpClient httpClient;
    private boolean live;
    private NativePlaybackRequest.TemporaryEntry temporaryEntry;
    private boolean hls;
    private boolean autoplay = true;
    private boolean failed;
    /** Error code or unsupported codecs, shown under the failure message (never a URL). */
    private String failureDetail = "";
    private boolean retriedOnce;
    private boolean ended;
    private boolean started;
    private boolean positionVerified;
    private boolean canSnapshotCurrentPlayer;
    private boolean preserveSavedPosition;
    private long position;
    private long duration;
    private long played;
    private long initialSeek;
    private boolean seedCaptions;
    private TrackSelectionParameters trackPreferences;
    private String requestId;
    private final Handler checkpointHandler = new Handler(Looper.getMainLooper());
    private final Runnable cacheCheckpoint = new Runnable() {
        @Override
        public void run() {
            if (player == null || isFinishing() || !ownsCheckpoint()) return;
            pausedCheckpoint = playbackResult();
            checkpointHandler.postDelayed(this, 1000);
        }
    };

    @Override
    protected void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        requestId = getIntent().getStringExtra("requestId");
        current = new WeakReference<>(this);
        if (requestId == null || !requestId.equals(checkpointId)) pausedCheckpoint = null;
        checkpointId = requestId;
        String url = getIntent().getStringExtra("url");
        stream = url == null ? null : HttpUrl.parse(url);
        file = getIntent().getStringExtra("file");
        if (stream == null) {
            finish();
            return;
        }
        setContentView(R.layout.activity_native_player);
        view = findViewById(R.id.native_player);
        if (savedState != null) view.setPictureMode(savedState.getInt("pictureMode"));
        controls = new NativePlayerControls(this, view);
        // Mimet: subtitle size shared with the TV and PC (1 = normal).
        float subtitleScale = getIntent().getFloatExtra("subtitleScale", 1f);
        if (subtitleScale >= 0.5f && subtitleScale <= 3f && subtitleScale != 1f
            && view.getSubtitleView() != null) {
            view.getSubtitleView().setFractionalTextSize(
                androidx.media3.ui.SubtitleView.DEFAULT_TEXT_SIZE_FRACTION * subtitleScale);
        }
        muteButton = findViewById(R.id.native_mute);
        nativeVolume = getIntent().getFloatExtra("volume", 1f);
        audibleVolume = nativeVolume > 0f ? nativeVolume : getIntent().getFloatExtra("audibleVolume", 0.5f);
        if (audibleVolume == 0f) audibleVolume = 0.5f;
        live = getIntent().getBooleanExtra("live", false);
        hls = getIntent().getBooleanExtra("hls", false);
        seedCaptions = getIntent().getBooleanExtra("captions", false);
        position = live ? 0 : getIntent().getLongExtra("position", 0);
        if (savedState != null) {
            nativeVolume = savedState.getFloat("volume", nativeVolume);
            position = savedState.getLong("position");
            duration = savedState.getLong("duration");
            positionVerified = savedState.getBoolean("positionVerified");
            started = savedState.getBoolean("started");
            played = savedState.getLong("played");
            failed = savedState.getBoolean("failed");
            failureDetail = savedState.getString("failureDetail", "");
            hls = savedState.getBoolean("hls", hls);
            autoplay = savedState.getBoolean("playWhenReady");
            seedCaptions = savedState.getBoolean("seedCaptions", seedCaptions);
            Bundle tracks = savedState.getBundle("trackPreferences");
            if (tracks != null) trackPreferences = TrackSelectionParameters.fromBundle(tracks);
            if (live && getIntent().getBooleanExtra("requiresFreshStreamUrl", false)) {
                // A recreated activity cannot reuse the portal lease from its intent.
                finish();
                return;
            }
        }
        muteButton.setOnClickListener(button -> {
            if (player == null) return;
            nativeVolume = nativeVolume == 0f ? audibleVolume : 0f;
            player.setVolume(nativeVolume);
            updateMuteButton();
            view.showController();
        });
        updateMuteButton();
        pip = new NativePlayerPip(this);
        episode = new NativePlayerEpisode(this, view, () -> {
            nextRequested = true;
            finish();
        });
        if (!Prefs.isTvDevice(this)) {
            gestures = new NativePlayerGestures(this, view, live, episode::setHidden);
            findViewById(R.id.native_lock).setVisibility(View.VISIBLE);
        }
        if (pip.isSupported()) {
            View small = findViewById(R.id.native_pip);
            small.setVisibility(View.VISIBLE);
            small.setOnClickListener(button -> pip.enter(player));
        }
        listen = new NativePlayerListen(this, new NativePlayerListen.Host() {
            @Override
            public ExoPlayer player() {
                return failed ? null : player;
            }

            @Override
            public MediaSession session() {
                return mediaSession;
            }

            @Override
            public void changed(boolean on) {
                pip.setOff(on);
                pip.update(player, failed);
            }
        });
        view.setShowRewindButton(!live);
        view.setShowFastForwardButton(!live);
        view.requestFocus();
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (stream == null || isFinishing()) return;
        if (player != null) {
            // The sound went on with the screen off; the picture joins again.
            listen.comeBack();
            return;
        }
        if (failed) {
            showError();
            return;
        }
        // Media3's default exception logging can include signed media URLs.
        Log.setLogLevel(Log.LOG_LEVEL_OFF);
        if (httpClient == null) {
            httpClient = (OkHttpClient) getLastNonConfigurationInstance();
            if (httpClient == null) {
                if (live && getIntent().getBooleanExtra("requiresFreshStreamUrl", false)) {
                    temporaryEntry = new NativePlaybackRequest.TemporaryEntry(stream, !hls);
                }
                httpClient = NativePlaybackRequest.client(stream,
                    getIntent().getBundleExtra("headers"), temporaryEntry);
            }
        }
        DataSource.Factory dataSource = file != null ? new DefaultDataSource.Factory(this) : new OkHttpDataSource.Factory(httpClient);
        if (file == null) MimetDownloads.get(this).setStreaming("player", true);
        DefaultMediaSourceFactory mediaSources = new DefaultMediaSourceFactory(dataSource);
        NativePlaybackRequest.TemporaryEntry entry = temporaryEntry;
        if (entry != null) {
            mediaSources.setLoadErrorHandlingPolicy(new DefaultLoadErrorHandlingPolicy() {
                @Override
                public long getRetryDelayMsFor(LoadErrorInfo error) {
                    long retryDelay = super.getRetryDelayMsFor(error);
                    if (entry.reopenRejected()
                        || (retryDelay != C.TIME_UNSET && entry.wouldReopen(error.loadEventInfo.dataSpec.uri))) {
                        // Retrying this request would reopen the same portal lease.
                        retryNeedsFreshLink = true;
                        return C.TIME_UNSET;
                    }
                    return retryDelay;
                }
            });
        }
        DefaultRenderersFactory renderers = new DefaultRenderersFactory(this)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON);
        player = new ExoPlayer.Builder(this, renderers)
            .setMediaSourceFactory(mediaSources)
            .setSeekBackIncrementMs(15_000)
            .setSeekForwardIncrementMs(30_000)
            .setAudioAttributes(AudioAttributes.DEFAULT, true)
            .setHandleAudioBecomingNoisy(true)
            .setUsePlatformDiagnostics(false)
            .build();
        player.setVolume(nativeVolume);
        if (trackPreferences == null) {
            // The app seeds captions. Android's caption language must not turn them on by itself.
            TrackSelectionParameters.Builder preferences = player.getTrackSelectionParameters().buildUpon()
                .setPreferredTextLanguages()
                .setIgnoredTextSelectionFlags(~C.SELECTION_FLAG_FORCED);
            // Mimet: the dub and subtitle language picked on any device (watch sync).
            String audioLanguage = getIntent().getStringExtra("audioLanguage");
            String textLanguage = getIntent().getStringExtra("textLanguage");
            if (audioLanguage != null && !audioLanguage.isEmpty()) {
                preferences.setPreferredAudioLanguages(audioLanguage);
            }
            if (textLanguage != null && !textLanguage.isEmpty() && !"off".equals(textLanguage)) {
                preferences.setPreferredTextLanguages(textLanguage);
            }
            trackPreferences = preferences.build();
        }
        player.setTrackSelectionParameters(trackPreferences);
        stats = new PlaybackStatsListener(false, null);
        player.addAnalyticsListener(stats);
        player.addListener(new Player.Listener() {
            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                started |= isPlaying;
                if (isPlaying) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                pip.update(player, failed);
                listen.update();
            }

            @Override
            public void onVideoSizeChanged(VideoSize size) {
                pip.update(player, failed);
            }

            @Override
            public void onTracksChanged(Tracks tracks) {
                controls.updateTracks(tracks);
                if (hasUnsupportedTrack(tracks, C.TRACK_TYPE_VIDEO)
                    || hasUnsupportedTrack(tracks, C.TRACK_TYPE_AUDIO)) {
                    failed = true;
                    failureDetail = unsupportedFormats(tracks);
                    player.stop();
                    showError();
                    return;
                }
                selectInitialCaption(tracks);
            }

            @Override
            public void onPlaybackStateChanged(int state) {
                if (failed) return;
                if (state == Player.STATE_READY) {
                    applyInitialSeek();
                    canSnapshotCurrentPlayer = !preserveSavedPosition;
                    positionVerified |= canSnapshotCurrentPlayer;
                }
                if (state == Player.STATE_ENDED && player.getPlaybackState() == Player.STATE_ENDED
                    && !isFinishing()) {
                    ended = true;
                    finish();
                }
            }

            @Override
            public void onPlayerError(PlaybackException error) {
                if (!hls && !isFinishing() && error.getCause() instanceof UnrecognizedInputFormatException) {
                    // A manifest may be served behind an extensionless URL or a redirect.
                    HttpUrl manifest = entry == null ? stream : entry.prepareHlsManifest();
                    if (manifest != null) {
                        hls = true;
                        prepareStream(manifest);
                        return;
                    }
                    retryNeedsFreshLink = true;
                }
                if (!retriedOnce && !isFinishing() && error.errorCode >= 2000 && error.errorCode < 3000) {
                    // Network or HTTP error. The web player may still hold the provider's single
                    // connection for a moment, so try once more after it has let go.
                    retriedOnce = true;
                    view.postDelayed(() -> {
                        if (player != null && !isFinishing()) player.prepare();
                    }, 2500);
                    return;
                }
                failed = true;
                failureDetail = describe(error);
                if (retryNeedsFreshLink) {
                    finish();
                    return;
                }
                showError();
            }
        });
        view.setPlayer(live ? new ForwardingPlayer(player) {
            @Override
            public Player.Commands getAvailableCommands() {
                return super.getAvailableCommands().buildUpon().removeAll(
                    Player.COMMAND_SEEK_TO_DEFAULT_POSITION, Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM,
                    Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM, Player.COMMAND_SEEK_TO_PREVIOUS,
                    Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM, Player.COMMAND_SEEK_TO_NEXT,
                    Player.COMMAND_SEEK_TO_MEDIA_ITEM, Player.COMMAND_SEEK_BACK, Player.COMMAND_SEEK_FORWARD
                ).build();
            }

            @Override
            public boolean isCommandAvailable(int command) {
                return getAvailableCommands().contains(command);
            }
        } : player);
        prepareStream(stream);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (player != null && !failed && !isFinishing()) {
            if (mediaSession == null) openMediaSession();
            // Back from the small window: whatever the person chose there stays.
            if (!keptPlaying) player.setPlayWhenReady(autoplay);
            episode.start();
            listen.ready();
        }
        keptPlaying = false;
        small = false;
        checkpointHandler.removeCallbacks(cacheCheckpoint);
        checkpointHandler.post(cacheCheckpoint);
    }

    private void openMediaSession() {
        Player sessionPlayer = new ForwardingSimpleBasePlayer(player) {
            @Override
            protected State getState() {
                State state = super.getState();
                // Media3 errors can carry provider URLs, which the system session does not need.
                return state.buildUpon().setPlayerError(null).build();
            }

            @Override
            protected ListenableFuture<?> handleStop() {
                finish();
                return Futures.immediateVoidFuture();
            }
        };
        mediaSession = new MediaSession.Builder(this, sessionPlayer)
            .setId(UUID.randomUUID().toString())
            .setCallback(new MediaSession.Callback() {
                @Override
                public ListenableFuture<MediaSession.ConnectionResult> onConnectAsync(
                    MediaSession session, MediaSession.ControllerInfo controller) {
                    if (!controller.isTrusted()) {
                        return Futures.immediateFuture(MediaSession.ConnectionResult.reject());
                    }
                    // Keep provider URLs and media-item replacement out of Android's transport controls.
                    Player.Commands.Builder commands = new Player.Commands.Builder()
                        .addAll(Player.COMMAND_PLAY_PAUSE, Player.COMMAND_STOP);
                    if (!live) commands.addAll(Player.COMMAND_SEEK_BACK, Player.COMMAND_SEEK_FORWARD);
                    return Futures.immediateFuture(MediaSession.ConnectionResult.accept(SessionCommands.EMPTY, commands.build()));
                }

                @Override
                public boolean onMediaButtonEvent(MediaSession session, MediaSession.ControllerInfo controller, Intent intent) {
                    KeyEvent event = intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
                    return controller.isTrusted() && event != null
                        && event.getKeyCode() == KeyEvent.KEYCODE_MEDIA_STOP && handleExitKey(event);
                }
            }).build();
    }

    @Override
    public Object onRetainNonConfigurationInstance() {
        return httpClient;
    }

    private void prepareStream(HttpUrl url) {
        canSnapshotCurrentPlayer = false;
        preserveSavedPosition = false;
        MediaItem.Builder media = new MediaItem.Builder()
            .setUri(file != null ? Uri.fromFile(new File(file)) : Uri.parse(url.toString()));
        if (hls) media.setMimeType(MimeTypes.APPLICATION_M3U8);
        initialSeek = live ? 0 : position;
        player.setMediaItem(media.build());
        player.prepare();
    }

    private void applyInitialSeek() {
        long seek = initialSeek;
        initialSeek = 0;
        if (seek <= 0) return;
        // An out-of-range seek during preparation can leave a progressive stream at EOF.
        long length = player.getDuration();
        if (length != C.TIME_UNSET && seek >= length) return;
        preserveSavedPosition = !player.isCurrentMediaItemSeekable();
        if (!preserveSavedPosition) player.seekTo(seek);
    }

    private void selectInitialCaption(Tracks tracks) {
        if (!seedCaptions) return;
        for (Tracks.Group group : tracks.getGroups()) {
            if (group.getType() != C.TRACK_TYPE_TEXT) continue;
            for (int index = 0; index < group.length; index++) {
                if (!group.isTrackSupported(index)
                    || (group.getTrackFormat(index).selectionFlags & C.SELECTION_FLAG_FORCED) != 0) continue;
                seedCaptions = false;
                player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                    .setOverrideForType(new TrackSelectionOverride(group.getMediaTrackGroup(), index)).build());
                return;
            }
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
            controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            controller.hide(WindowInsetsCompat.Type.systemBars());
        }
    }

    private static boolean hasUnsupportedTrack(Tracks tracks, int type) {
        return tracks.containsType(type) && !tracks.isTypeSupported(type, true);
    }

    private void updateMuteButton() {
        boolean muted = nativeVolume == 0f;
        muteButton.setImageResource(muted ? R.drawable.native_ic_volume_off : R.drawable.native_ic_volume);
        muteButton.setContentDescription(getString(muted
            ? R.string.native_playback_unmute : R.string.native_playback_mute));
    }

    /** Codecs of the video or audio type that has no playable track, such as audio/eac3. */
    private static String unsupportedFormats(Tracks tracks) {
        StringBuilder formats = new StringBuilder();
        for (Tracks.Group group : tracks.getGroups()) {
            int type = group.getType();
            if ((type != C.TRACK_TYPE_VIDEO && type != C.TRACK_TYPE_AUDIO)
                || tracks.isTypeSupported(type, true)) continue;
            for (int i = 0; i < group.length; i++) {
                androidx.media3.common.Format format = group.getTrackFormat(i);
                String codec = format.sampleMimeType != null ? format.sampleMimeType : "?";
                if (format.codecs != null) codec += " (" + format.codecs + ")";
                if (formats.indexOf(codec) >= 0) continue;
                if (formats.length() > 0) formats.append(", ");
                formats.append(codec);
            }
        }
        return formats.length() > 0 ? "Desteklenmeyen biçim: " + formats : "";
    }

    private static String describe(PlaybackException error) {
        String detail = error.getErrorCodeName();
        Throwable cause = error.getCause();
        if (cause instanceof androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) {
            detail += " · HTTP "
                + ((androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) cause).responseCode;
        }
        return detail;
    }

    private void showError() {
        String message = getString(R.string.native_playback_failed);
        view.setCustomErrorMessage(failureDetail.isEmpty() ? message : message + "\n" + failureDetail);
        view.setUseController(false);
        controls.showError();
        episode.setHidden(true);
        pip.update(player, true);
        listen.end();
        releaseMediaSession();
    }

    private void releaseMediaSession() {
        if (mediaSession == null) return;
        mediaSession.release();
        mediaSession = null;
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (listen != null && listen.keeps()) return;
        // The small window goes on playing. Android 12 and newer opens it itself.
        if (pip != null && pip.keeps(player, failed)
            && (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S || pip.enter(player))) return;
        // Home can be followed by a launcher relaunch before onStop delivers the result.
        if (!isFinishing()) finish();
    }

    @Override
    public void onPictureInPictureModeChanged(boolean small, Configuration config) {
        super.onPictureInPictureModeChanged(small, config);
        if (view == null) return;
        this.small |= small;
        if (small) {
            controls.dismiss();
            if (gestures != null) {
                if (gestures.isLocked()) gestures.setLocked(false);
                gestures.reset();
            }
            view.hideController();
            findViewById(R.id.native_controls).setVisibility(View.GONE);
        }
        if (!failed) view.setUseController(!small);
        episode.setHidden(small || failed);
    }

    @Override
    protected void onPause() {
        if (pip != null && (pip.isActive() || pip.keeps(player, failed) || listen.keeps())) {
            // Paused but maybe still on screen; onStop ends the playback.
            keptPlaying = true;
            super.onPause();
            return;
        }
        checkpointHandler.removeCallbacks(cacheCheckpoint);
        releaseMediaSession();
        if (player != null) {
            autoplay = player.getPlayWhenReady();
            player.pause();
            if (!isFinishing() && ownsCheckpoint()) pausedCheckpoint = playbackResult();
        }
        super.onPause();
    }

    @Override
    protected void onStop() {
        if (episode != null) episode.stop();
        // With the screen off even the small window goes on as sound; closed by hand it ends.
        boolean closed = small && getSystemService(PowerManager.class).isInteractive();
        if (keptPlaying && !closed && !isChangingConfigurations() && listen.leave()) {
            if (controls != null) controls.dismiss();
            super.onStop();
            return;
        }
        checkpointHandler.removeCallbacks(cacheCheckpoint);
        releaseMediaSession();
        if (controls != null) controls.dismiss();
        releasePlayer();
        if (temporaryEntry != null && httpClient != null) httpClient.connectionPool().evictAll();
        keptPlaying = false;
        super.onStop();
        // Other ways of leaving the player may stop it without a user leave hint.
        if (!isFinishing() && !isChangingConfigurations()) finish();
    }

    private void releasePlayer() {
        if (listen != null) listen.end();
        if (player == null) return;
        snapshot();
        played = playedMs();
        trackPreferences = listen.withPicture(player.getTrackSelectionParameters());
        if (keptPlaying) autoplay = player.getPlayWhenReady();
        view.setPlayer(null);
        player.release();
        player = null;
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        snapshot();
        if (view != null) outState.putInt("pictureMode", view.getPictureMode());
        outState.putFloat("volume", nativeVolume);
        outState.putLong("position", position);
        outState.putLong("duration", duration);
        outState.putBoolean("positionVerified", positionVerified);
        outState.putBoolean("started", started);
        outState.putLong("played", playedMs());
        outState.putBoolean("failed", failed);
        outState.putString("failureDetail", failureDetail);
        outState.putBoolean("hls", hls);
        outState.putBoolean("playWhenReady", autoplay);
        outState.putBoolean("seedCaptions", seedCaptions);
        TrackSelectionParameters tracks = player == null ? trackPreferences
            : listen.withPicture(player.getTrackSelectionParameters());
        if (tracks != null) outState.putBundle("trackPreferences", tracks.toBundle());
        super.onSaveInstanceState(outState);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (view != null && findViewById(R.id.native_controls).hasFocus()) view.showController();
        if (controls != null && controls.handleKeyEvent(event)) return true;
        return handleExitKey(event) || super.dispatchKeyEvent(event);
    }

    private boolean handleExitKey(KeyEvent event) {
        int code = event.getKeyCode();
        if (code == KeyEvent.KEYCODE_BACK || code == KeyEvent.KEYCODE_MEDIA_STOP) {
            if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled()) {
                if (code == KeyEvent.KEYCODE_BACK && gestures != null && gestures.isLocked()) gestures.showUnlock();
                else finish();
            }
            return true;
        }
        return false;
    }

    @Override
    public void finish() {
        Intent result = playbackResult();
        if (ownsCheckpoint() && !isFinishing()) {
            pausedCheckpoint = result;
            Bundle content = getIntent().getBundleExtra("checkpointContent");
            if (content != null) {
                new NativePlaybackCheckpoints(this).saveResult(content, requestId, result);
            }
        }
        setResult(RESULT_OK, result);
        // Android can route media buttons to this session until onStop runs.
        releaseMediaSession();
        if (listen != null && listen.isAway()) {
            // Already stopped, so onStop does not end this playback; not from inside its own callback.
            if (player != null) player.pause();
            checkpointHandler.post(this::releasePlayer);
        }
        super.finish();
    }

    /** Run the child's final snapshot path before the framework marks it finishing. */
    static boolean finishRequest(String id) {
        NativePlayerActivity activity = current.get();
        if (activity == null || !id.equals(activity.requestId)) return false;
        if (!activity.isFinishing()) activity.finish();
        return true;
    }

    @Override
    protected void onDestroy() {
        checkpointHandler.removeCallbacks(cacheCheckpoint);
        releaseMediaSession();
        releasePlayer();
        // A newer player on screen keeps the connection.
        if (current.get() == this || current.get() == null) MimetDownloads.get(this).setStreaming("player", false);
        if (current.get() == this) current.clear();
        super.onDestroy();
    }

    static Intent takeCheckpoint(String id) {
        if (!id.equals(checkpointId)) return null;
        Intent result = pausedCheckpoint;
        checkpointId = null;
        pausedCheckpoint = null;
        return result;
    }

    static void revokeCheckpoint(String id) {
        takeCheckpoint(id);
    }

    private boolean ownsCheckpoint() {
        return requestId != null && requestId.equals(checkpointId);
    }

    private Intent playbackResult() {
        snapshot();
        boolean completed = ended && started && !live;
        // At natural EOF, the terminal playhead gives the runtime of a stream
        // that did not advertise its duration. Back and Home keep the resume guard.
        if (completed && player != null) {
            duration = Math.max(1000, Math.max(player.getDuration(), player.getCurrentPosition()));
            position = duration;
        }
        boolean savePosition = positionVerified || completed;
        return new Intent().putExtra("savedAt", System.currentTimeMillis())
            .putExtra("position", savePosition ? position : 0)
            .putExtra("duration", savePosition ? duration : 0)
            .putExtra("played", playedMs()).putExtra("started", started)
            .putExtra("ended", completed || (live && ended)).putExtra("failed", failed)
            .putExtra("next", nextRequested);
    }

    private long playedMs() {
        if (player == null) return played;
        PlaybackStats snapshot = stats.getCombinedPlaybackStats();
        return played + snapshot.getTotalPlayTimeMs();
    }

    private void snapshot() {
        if (player == null || live || !canSnapshotCurrentPlayer) return;
        duration = Math.max(0, player.getDuration());
        position = Math.max(0, player.getCurrentPosition());
        if (duration > 0) position = Math.min(duration, position);
    }
}
