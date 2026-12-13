package com.lynkts.lynktv;

import android.content.Context;
import android.net.Uri;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;

/** One player setup for preview and full screen, tuned for IPTV. */
final class Playback {
    private Playback() {}

    static ExoPlayer create(Context context) {
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
                .setAllowCrossProtocolRedirects(true)
                .setUserAgent("LYNK TV (Android) ExoPlayer")
                .setConnectTimeoutMs(15000)
                .setReadTimeoutMs(30000);
        // Keep 30-90 s buffered and start after 3 s (8 s after a stall), so a
        // provider hiccup is absorbed instead of stopping to reload.
        DefaultLoadControl buffer = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(30_000, 90_000, 3_000, 8_000)
                .setPrioritizeTimeOverSizeThresholds(true)
                .build();
        return new ExoPlayer.Builder(context,
                        // Platform decoders first; FFmpeg (AC3, E-AC3, MP2, DTS...) when they can't.
                        new DefaultRenderersFactory(context)
                                .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON))
                .setMediaSourceFactory(new DefaultMediaSourceFactory(context).setDataSourceFactory(http))
                .setLoadControl(buffer)
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(C.USAGE_MEDIA)
                        .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                        .build(), true)
                .build();
    }

    /** Live streams play ~12 s behind the live edge, like other IPTV players. */
    static MediaItem item(Uri uri, String title) {
        return new MediaItem.Builder()
                .setUri(uri)
                .setMediaMetadata(new MediaMetadata.Builder().setTitle(title).build())
                .setLiveConfiguration(new MediaItem.LiveConfiguration.Builder()
                        .setTargetOffsetMs(12_000)
                        .setMinOffsetMs(8_000)
                        .build())
                .build();
    }
}
