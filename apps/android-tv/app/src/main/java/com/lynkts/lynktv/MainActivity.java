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

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);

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
        setContentView(web);
        web.requestFocus();

        if (state == null) web.loadUrl(HOME);
        else web.restoreState(state);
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
            if (event.getAction() == KeyEvent.ACTION_UP) {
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
                Intent intent = new Intent(MainActivity.this, PlayerActivity.class);
                intent.setData(Uri.parse(url));
                intent.putExtra(PlayerActivity.EXTRA_TITLE, title);
                intent.putExtra(PlayerActivity.EXTRA_START, startMs);
                player.launch(intent);
            });
        }

        @JavascriptInterface
        public void exit() {
            runOnUiThread(MainActivity.this::finish);
        }
    }
}
