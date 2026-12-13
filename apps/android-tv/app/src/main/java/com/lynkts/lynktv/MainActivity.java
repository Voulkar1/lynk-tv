package com.lynkts.lynktv;

import android.annotation.SuppressLint;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.KeyEvent;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.webkit.WebViewAssetLoader;

/**
 * LYNK TV for Fire TV / Android TV: the LYNK TV web app (bundled in
 * assets/www) in a WebView, with streams handed to the native PlayerActivity.
 */
public class MainActivity extends AppCompatActivity {
    private static final String HOME =
            "https://appassets.androidplatform.net/assets/www/index.html";

    private WebView web;
    private ActivityResultLauncher<Intent> player;
    private PreviewPlayer preview;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setVolumeControlStream(android.media.AudioManager.STREAM_MUSIC);

        player = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    Intent data = result.getData();
                    long position = data == null ? 0 : data.getLongExtra(PlayerActivity.EXTRA_POSITION, 0);
                    long duration = data == null ? 0 : data.getLongExtra(PlayerActivity.EXTRA_DURATION, 0);
                    boolean ended = data != null && data.getBooleanExtra(PlayerActivity.EXTRA_ENDED, false);
                    web.evaluateJavascript(
                            "window.__lynkNativeDone && window.__lynkNativeDone("
                                    + position + "," + duration + "," + ended + ")",
                            null);
                });

        final WebViewAssetLoader assets = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        web = new WebView(this);
        web.setBackgroundColor(0xFF121212);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        // The page sets a 1920 px viewport on Android; fit it to the screen.
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setTextZoom(100);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assets.shouldInterceptRequest(request.getUrl());
            }
        });
        web.addJavascriptInterface(new Bridge(), "LynkAndroid");
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        // TV-safe area: TVs crop the screen edges (overscan), so keep the
        // app 5% in from each side, as Android TV's design guidelines ask.
        android.widget.FrameLayout frame = new android.widget.FrameLayout(this);
        frame.setBackgroundColor(0xFF121212);
        android.util.DisplayMetrics screen = getResources().getDisplayMetrics();
        int padX = Math.round(screen.widthPixels * 0.05f);
        int padY = Math.round(screen.heightPixels * 0.05f);
        frame.setPadding(padX, padY, padX, padY);
        frame.addView(web, new android.widget.FrameLayout.LayoutParams(
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(frame);
        preview = new PreviewPlayer(this, frame, web, code -> web.post(() ->
                web.evaluateJavascript(
                        "window.__lynkPreviewError && window.__lynkPreviewError('" + code + "')",
                        null)));
        web.requestFocus();

        if (state == null) web.loadUrl(HOME);
        else web.restoreState(state);
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (preview != null) preview.hide();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (preview != null) preview.release();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    /** The remote's Back key goes to the app (Escape), which decides what Back means. */
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event.getKeyCode() == KeyEvent.KEYCODE_BACK) {
            // Act on the press only: a release can belong to a Back press
            // made inside the player, which already closed it.
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                web.evaluateJavascript(
                        "(function(){var t=document.activeElement||document.body;"
                                + "t.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',keyCode:27,bubbles:true}));"
                                + "t.dispatchEvent(new KeyboardEvent('keyup',{key:'Escape',keyCode:27,bubbles:true}));})()",
                        null);
            }
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    private class Bridge {
        @JavascriptInterface
        public void play(String url, String title, long startMs) {
            runOnUiThread(() -> {
                preview.hide();
                Intent intent = new Intent(MainActivity.this, PlayerActivity.class);
                intent.setData(Uri.parse(url));
                intent.putExtra(PlayerActivity.EXTRA_TITLE, title);
                intent.putExtra(PlayerActivity.EXTRA_START, startMs);
                player.launch(intent);
            });
        }

        @JavascriptInterface
        public void playMedia(String url, String title, long startMs, String info) {
            runOnUiThread(() -> {
                preview.hide();
                Intent intent = new Intent(MainActivity.this, PlayerActivity.class);
                intent.setData(Uri.parse(url));
                intent.putExtra(PlayerActivity.EXTRA_TITLE, title);
                intent.putExtra(PlayerActivity.EXTRA_START, startMs);
                intent.putExtra(PlayerActivity.EXTRA_INFO, info);
                player.launch(intent);
            });
        }

        @JavascriptInterface
        public void preview(String url, float x, float y, float width, float height, float pageWidth) {
            runOnUiThread(() -> preview.show(url, x, y, width, height, pageWidth));
        }

        @JavascriptInterface
        public void stopPreview() {
            runOnUiThread(() -> preview.hide());
        }

        @JavascriptInterface
        public void exit() {
            runOnUiThread(MainActivity.this::finish);
        }
    }
}
