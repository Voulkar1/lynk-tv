package com.lynkts.lynktv;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.PlayerView;

/** Full-screen native player (Media3 / ExoPlayer): HLS, MPEG-TS, MP4, MKV. */
public class PlayerActivity extends AppCompatActivity {
    static final String EXTRA_TITLE = "title";
    static final String EXTRA_START = "startMs";
    static final String EXTRA_INFO = "info";
    static final String EXTRA_POSITION = "positionMs";
    static final String EXTRA_DURATION = "durationMs";
    static final String EXTRA_ENDED = "ended";

    private ExoPlayer player;
    private PlayerView view;
    private boolean ended;
    private SubtitlePicker subtitles;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        // Volume buttons adjust media volume (not a fixed system stream).
        setVolumeControlStream(android.media.AudioManager.STREAM_MUSIC);

        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
                .setAllowCrossProtocolRedirects(true)
                .setUserAgent("LYNK TV (Android) ExoPlayer")
                .setConnectTimeoutMs(15000)
                .setReadTimeoutMs(20000);

        player = new ExoPlayer.Builder(this,
                    // Platform decoders first, FFmpeg (AC3, E-AC3, MP2, DTS...) when they can't.
                    new androidx.media3.exoplayer.DefaultRenderersFactory(this)
                            .setExtensionRendererMode(
                                    androidx.media3.exoplayer.DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON))
                .setMediaSourceFactory(new DefaultMediaSourceFactory(this).setDataSourceFactory(http))
                .setAudioAttributes(new androidx.media3.common.AudioAttributes.Builder()
                        .setUsage(C.USAGE_MEDIA)
                        .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                        .build(), true)
                .build();

        view = new PlayerView(this);
        view.setKeepContentOnPlayerReset(true);
        view.setShowBuffering(PlayerView.SHOW_BUFFERING_ALWAYS);
        view.setControllerShowTimeoutMs(3500);
        // Subtitles and audio tracks the stream carries (CC button).
        view.setShowSubtitleButton(true);
        view.setPlayer(player);
        setContentView(view);
        view.requestFocus();
        // Video fills the screen; the controls stay inside the TV-safe area
        // (TVs crop the outer edges).
        android.util.DisplayMetrics screen = getResources().getDisplayMetrics();
        android.view.View controls = view.findViewById(androidx.media3.ui.R.id.exo_controller);
        if (controls != null)
            controls.setPadding(
                    Math.round(screen.widthPixels * 0.05f),
                    Math.round(screen.heightPixels * 0.05f),
                    Math.round(screen.widthPixels * 0.05f),
                    Math.round(screen.heightPixels * 0.05f));

        Uri uri = getIntent().getData();
        String title = getIntent().getStringExtra(EXTRA_TITLE);
        long start = getIntent().getLongExtra(EXTRA_START, 0);
        MediaItem item = new MediaItem.Builder()
                .setUri(uri)
                .setMediaMetadata(new MediaMetadata.Builder().setTitle(title).build())
                .build();

        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_ENDED) {
                    ended = true;
                    close();
                }
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                Toast.makeText(PlayerActivity.this,
                        "No se pudo reproducir este canal (" + error.getErrorCodeName() + ")",
                        Toast.LENGTH_LONG).show();
                close();
            }
        });

        subtitles = new SubtitlePicker(this, player, getIntent().getStringExtra(EXTRA_INFO));
        if (subtitles.available())
            Toast.makeText(this, "☰ Menú: subtítulos en otros idiomas", Toast.LENGTH_LONG).show();

        if (start > 0) player.setMediaItem(item, start);
        else player.setMediaItem(item);
        player.setPlayWhenReady(true);
        player.prepare();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            switch (event.getKeyCode()) {
                case KeyEvent.KEYCODE_BACK:
                    if (view.isControllerFullyVisible()) view.hideController();
                    else close();
                    return true;
                case KeyEvent.KEYCODE_MENU:
                case KeyEvent.KEYCODE_CAPTIONS:
                    subtitles.open();
                    return true;
                case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
                    player.setPlayWhenReady(!player.getPlayWhenReady());
                    return true;
                case KeyEvent.KEYCODE_DPAD_CENTER:
                case KeyEvent.KEYCODE_ENTER:
                case KeyEvent.KEYCODE_DPAD_LEFT:
                case KeyEvent.KEYCODE_DPAD_RIGHT:
                case KeyEvent.KEYCODE_DPAD_UP:
                case KeyEvent.KEYCODE_DPAD_DOWN:
                    if (!view.isControllerFullyVisible()) {
                        view.showController();
                        return true;
                    }
                    break;
                default:
                    break;
            }
        } else if (event.getKeyCode() == KeyEvent.KEYCODE_BACK) {
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    private void close() {
        if (isFinishing()) return;
        Intent result = new Intent();
        long duration = player.getDuration();
        result.putExtra(EXTRA_POSITION, player.getCurrentPosition());
        result.putExtra(EXTRA_DURATION, duration == C.TIME_UNSET ? 0 : duration);
        result.putExtra(EXTRA_ENDED, ended);
        setResult(RESULT_OK, result);
        finish();
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (!isFinishing()) player.setPlayWhenReady(false);
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        player.release();
    }
}
