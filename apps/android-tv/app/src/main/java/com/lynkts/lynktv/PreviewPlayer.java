package com.lynkts.lynktv;

import android.content.Context;
import android.net.Uri;
import android.view.View;
import android.webkit.WebView;
import android.widget.FrameLayout;

import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

/**
 * Live-channel preview: a native video view laid exactly over the web app's
 * preview box (the WebView itself cannot play these streams). It never takes
 * focus, so the remote keeps driving the channel list.
 */
final class PreviewPlayer {
    interface Listener {
        void onPreviewError(String code);
    }

    private final Context context;
    private final FrameLayout frame;
    private final WebView web;
    private final Listener listener;
    private ExoPlayer player;
    private PlayerView view;

    PreviewPlayer(Context context, FrameLayout frame, WebView web, Listener listener) {
        this.context = context;
        this.frame = frame;
        this.web = web;
        this.listener = listener;
    }

    /** Box in CSS px of a page laid out `pageWidth` CSS px wide. */
    void show(String url, float x, float y, float width, float height, float pageWidth) {
        if (pageWidth <= 0 || width <= 0 || height <= 0) return;
        if (player == null) {
            DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
                    .setAllowCrossProtocolRedirects(true)
                    .setUserAgent("LYNK TV (Android) ExoPlayer")
                    .setConnectTimeoutMs(15000)
                    .setReadTimeoutMs(20000);
            player = new ExoPlayer.Builder(context,
                    // Platform decoders first, FFmpeg (AC3, E-AC3, MP2, DTS...) when they can't.
                    new androidx.media3.exoplayer.DefaultRenderersFactory(context)
                            .setExtensionRendererMode(
                                    androidx.media3.exoplayer.DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON))
                    .setMediaSourceFactory(new DefaultMediaSourceFactory(context).setDataSourceFactory(http))
                    .setAudioAttributes(new androidx.media3.common.AudioAttributes.Builder()
                            .setUsage(androidx.media3.common.C.USAGE_MEDIA)
                            .setContentType(androidx.media3.common.C.AUDIO_CONTENT_TYPE_MOVIE)
                            .build(), true)
                    .build();
            player.addListener(new Player.Listener() {
                @Override
                public void onPlayerError(PlaybackException error) {
                    listener.onPreviewError(error.getErrorCodeName());
                }
            });
            view = new PlayerView(context);
            view.setUseController(false);
            view.setFocusable(false);
            view.setFocusableInTouchMode(false);
            view.setShowBuffering(PlayerView.SHOW_BUFFERING_ALWAYS);
            view.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
            view.setBackgroundColor(0xFF000000);
            view.setPlayer(player);
        }
        float scale = web.getWidth() / pageWidth;
        FrameLayout.LayoutParams box = new FrameLayout.LayoutParams(
                Math.round(width * scale), Math.round(height * scale));
        box.leftMargin = Math.round(x * scale);
        box.topMargin = Math.round(y * scale);
        if (view.getParent() == null) frame.addView(view, box);
        else view.setLayoutParams(box);
        view.setVisibility(View.VISIBLE);
        player.setMediaItem(MediaItem.fromUri(Uri.parse(url)));
        player.setPlayWhenReady(true);
        player.prepare();
    }

    void hide() {
        if (player != null) player.stop();
        if (view != null) view.setVisibility(View.GONE);
    }

    void release() {
        hide();
        if (view != null && view.getParent() != null) frame.removeView(view);
        if (player != null) player.release();
        player = null;
        view = null;
    }
}
