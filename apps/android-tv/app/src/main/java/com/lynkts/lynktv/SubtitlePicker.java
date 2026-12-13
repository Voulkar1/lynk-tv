package com.lynkts.lynktv;

import android.app.Activity;
import android.app.AlertDialog;
import android.net.Uri;
import android.widget.Toast;

import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.exoplayer.ExoPlayer;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * Subtitles from the LYNK server (OpenSubtitles): Menu on the remote lists the
 * languages found for this movie or episode; the chosen one is added to the
 * stream and shown. Spanish and English come first.
 */
final class SubtitlePicker {
    private final Activity activity;
    private final ExoPlayer player;
    private final JSONObject info;
    private JSONArray found;

    SubtitlePicker(Activity activity, ExoPlayer player, String infoJson) {
        this.activity = activity;
        this.player = player;
        JSONObject parsed;
        try {
            parsed = new JSONObject(infoJson == null ? "{}" : infoJson);
        } catch (Exception e) {
            parsed = new JSONObject();
        }
        this.info = parsed;
    }

    boolean available() {
        return info.optString("server").startsWith("http");
    }

    void open() {
        if (!available()) {
            toast("Subtítulos no disponibles para este contenido.");
            return;
        }
        if (found != null) {
            showChoices();
            return;
        }
        toast("Buscando subtítulos…");
        new Thread(() -> {
            try {
                StringBuilder query = new StringBuilder("/subtitles/search?");
                for (String key : new String[] {"type", "title", "year", "season", "episode", "tmdb", "parentTmdb"}) {
                    query.append(key).append('=')
                            .append(URLEncoder.encode(info.optString(key), "UTF-8")).append('&');
                }
                JSONObject body = new JSONObject(new String(get(query.toString()), "UTF-8"));
                JSONArray list = body.optJSONArray("subtitles");
                found = list == null ? new JSONArray() : list;
                activity.runOnUiThread(this::showChoices);
            } catch (Exception e) {
                toast("No se pudieron buscar subtítulos.");
            }
        }).start();
    }

    private void showChoices() {
        if (found.length() == 0) {
            toast("No se encontraron subtítulos para este título.");
            return;
        }
        List<JSONObject> rows = new ArrayList<>();
        for (int i = 0; i < found.length(); i++) rows.add(found.optJSONObject(i));
        Collections.sort(rows, (a, b) -> rank(a) - rank(b));
        List<String> labels = new ArrayList<>();
        labels.add("Sin subtítulos");
        for (JSONObject row : rows) labels.add(languageName(row.optString("language"))
                + (row.optBoolean("hearingImpaired") ? " (SDH)" : ""));
        new AlertDialog.Builder(activity)
                .setTitle("Subtítulos")
                .setItems(labels.toArray(new String[0]), (dialog, which) -> {
                    if (which == 0) disable();
                    else load(rows.get(which - 1));
                })
                .show();
    }

    private static int rank(JSONObject row) {
        String code = row.optString("language");
        if (code.startsWith("es")) return 0;
        if (code.startsWith("en")) return 1;
        return 2;
    }

    private static String languageName(String code) {
        String name = Locale.forLanguageTag(code).getDisplayName(new Locale("es"));
        if (name.isEmpty()) return code;
        return name.substring(0, 1).toUpperCase(Locale.ROOT) + name.substring(1);
    }

    private void disable() {
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build());
    }

    private void load(JSONObject row) {
        String language = row.optString("language");
        toast("Cargando subtítulos…");
        new Thread(() -> {
            try {
                byte[] text = get("/subtitles/file/" + row.optLong("fileId"));
                File file = new File(activity.getCacheDir(), "subtitle-" + language + ".srt");
                try (FileOutputStream out = new FileOutputStream(file)) {
                    out.write(text);
                }
                activity.runOnUiThread(() -> attach(file, language));
            } catch (Exception e) {
                toast(e.getMessage() != null && e.getMessage().startsWith("429")
                        ? "Límite diario de subtítulos alcanzado. Intenta mañana."
                        : "No se pudo descargar el subtítulo.");
            }
        }).start();
    }

    private void attach(File file, String language) {
        MediaItem current = player.getCurrentMediaItem();
        if (current == null) return;
        long position = player.getCurrentPosition();
        MediaItem.SubtitleConfiguration subtitle =
                new MediaItem.SubtitleConfiguration.Builder(Uri.fromFile(file))
                        .setMimeType(MimeTypes.APPLICATION_SUBRIP)
                        .setLanguage(language)
                        .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
                        .build();
        player.setMediaItem(current.buildUpon()
                .setSubtitleConfigurations(Collections.singletonList(subtitle))
                .build(), position);
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                .setPreferredTextLanguage(language)
                .build());
        player.prepare();
        player.setPlayWhenReady(true);
    }

    private byte[] get(String path) throws Exception {
        String server = info.optString("server").replaceAll("/+$", "");
        HttpURLConnection connection = (HttpURLConnection) new URL(server + path).openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        String token = info.optString("token");
        if (!token.isEmpty()) connection.setRequestProperty("Authorization", "Bearer " + token);
        int status = connection.getResponseCode();
        if (status != 200) throw new Exception(status + "");
        try (InputStream in = connection.getInputStream();
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16384];
            int read;
            while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
            return out.toByteArray();
        }
    }

    private void toast(String message) {
        activity.runOnUiThread(() -> Toast.makeText(activity, message, Toast.LENGTH_LONG).show());
    }
}
