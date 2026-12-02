package ch.tacvisor.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.net.Uri;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.speech.tts.TextToSpeech;
import android.util.Base64;
import android.util.SizeF;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.util.Locale;

/** Schnittstelle zwischen HUD (JavaScript) und Android. Im JS als window.Native erreichbar. */
public class Bridge {

    private final MainActivity act;
    private final SensorHub hub;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private MediaSaver.Handle video;

    Bridge(MainActivity a) {
        act = a;
        hub = SensorHub.get(a);
        tts = new TextToSpeech(a.getApplicationContext(), status -> {
            if (status == TextToSpeech.SUCCESS) {
                int r = tts.setLanguage(Locale.GERMAN);
                ttsReady = r != TextToSpeech.LANG_MISSING_DATA && r != TextToSpeech.LANG_NOT_SUPPORTED;
            }
        });
    }

    void shutdown() {
        try { if (tts != null) tts.shutdown(); } catch (Exception ignored) { }
        if (video != null) { MediaSaver.close(act, video); video = null; }
    }

    // ---------------------------------------------------------------- Status

    @JavascriptInterface
    public String state() { return hub.stateJson(); }

    @JavascriptInterface
    public String info() {
        JSONObject o = new JSONObject();
        try {
            o.put("version", BuildConfigHelper.versionName(act));
            o.put("sdk", Build.VERSION.SDK_INT);
            o.put("device", Build.MANUFACTURER + " " + Build.MODEL);
            o.put("cam", hasCamera());
            o.put("tts", ttsReady);
            float[] fov = cameraFov();
            o.put("hfov", fov[0]);
            o.put("vfov", fov[1]);
        } catch (Exception ignored) { }
        return o.toString();
    }

    @JavascriptInterface
    public boolean hasCamera() {
        return act.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    @JavascriptInterface
    public void requestPermissions() { act.runOnUiThread(act::askPermissions); }

    // ---------------------------------------------------------------- Agent-Aktionen

    @JavascriptInterface
    public void restartGps() { hub.restartLocation(); }

    @JavascriptInterface
    public void restartSensors() { hub.restartSensors(); }

    @JavascriptInterface
    public void ensureService() {
        act.runOnUiThread(() -> { if (!VisorService.running && hub.hasLocationPermission()) VisorService.start(act); });
    }

    @JavascriptInterface
    public void reloadUi() { act.runOnUiThread(act::recreateWebView); }

    // ---------------------------------------------------------------- Track

    @JavascriptInterface
    public void setTracking(boolean on) {
        hub.setTracking(on);
        ensureService();
    }

    @JavascriptInterface
    public String track(int from) { return hub.trackJson(from); }

    @JavascriptInterface
    public void clearTrack() { hub.clearTrack(); }

    // ---------------------------------------------------------------- Medien

    @JavascriptInterface
    public String savePhoto(String b64) {
        try {
            byte[] data = Base64.decode(b64, Base64.DEFAULT);
            String name = "TacVisor_" + stamp() + ".jpg";
            return MediaSaver.write(act, MediaSaver.PHOTO, name, "image/jpeg", data);
        } catch (Exception e) {
            return "";
        }
    }

    @JavascriptInterface
    public String videoStart(String mime) {
        try {
            if (video != null) MediaSaver.close(act, video);
            String ext = mime != null && mime.contains("mp4") ? "mp4" : "webm";
            String name = "TacVisor_" + stamp() + "." + ext;
            video = MediaSaver.open(act, MediaSaver.VIDEO, name, ext.equals("mp4") ? "video/mp4" : "video/webm");
            return name;
        } catch (Exception e) {
            video = null;
            return "";
        }
    }

    @JavascriptInterface
    public boolean videoChunk(String b64) {
        if (video == null) return false;
        try {
            video.os.write(Base64.decode(b64, Base64.DEFAULT));
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @JavascriptInterface
    public String videoEnd() {
        if (video == null) return "";
        String n = video.name;
        MediaSaver.close(act, video);
        video = null;
        return n;
    }

    @JavascriptInterface
    public String saveText(String name, String mime, String content) {
        try {
            return MediaSaver.write(act, MediaSaver.DOWNLOAD, name, mime, content.getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            return "";
        }
    }

    // ---------------------------------------------------------------- Offline-Karten

    @JavascriptInterface
    public void prefetchTiles(String jsonUrls) { TileCache.prefetch(act, jsonUrls); }

    @JavascriptInterface
    public void cancelPrefetch() { TileCache.pfCancel = true; }

    @JavascriptInterface
    public String prefetchStatus() { return TileCache.status(act); }

    @JavascriptInterface
    public double tileCacheMb() { return Math.round(TileCache.sizeBytes(act) / 104857.6) / 10.0; }

    @JavascriptInterface
    public void clearTiles() { new Thread(() -> TileCache.clear(act)).start(); }

    // ---------------------------------------------------------------- Ausgabe

    @JavascriptInterface
    public void speak(String text) {
        if (tts != null && ttsReady) tts.speak(text, TextToSpeech.QUEUE_ADD, null, "tv" + System.nanoTime());
    }

    @JavascriptInterface
    public void vibrate(int ms) {
        try {
            Vibrator v;
            if (Build.VERSION.SDK_INT >= 31) {
                android.os.VibratorManager vm = (android.os.VibratorManager) act.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                v = vm != null ? vm.getDefaultVibrator() : null;
            } else {
                v = getLegacyVibrator();
            }
            if (v != null) v.vibrate(VibrationEffect.createOneShot(Math.max(10, ms), VibrationEffect.DEFAULT_AMPLITUDE));
        } catch (Exception ignored) { }
    }

    @SuppressWarnings("deprecation")
    private Vibrator getLegacyVibrator() {
        return (Vibrator) act.getSystemService(Context.VIBRATOR_SERVICE);
    }

    @JavascriptInterface
    public void toast(String msg) {
        act.runOnUiThread(() -> Toast.makeText(act, msg, Toast.LENGTH_SHORT).show());
    }

    @JavascriptInterface
    public void openMap(double lat, double lon) {
        act.runOnUiThread(() -> {
            try {
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("geo:" + lat + "," + lon + "?q=" + lat + "," + lon));
                act.startActivity(i);
            } catch (Exception e) {
                Toast.makeText(act, "Keine Karten-App gefunden", Toast.LENGTH_SHORT).show();
            }
        });
    }

    @JavascriptInterface
    public void openUrl(String url) {
        if (url == null || !(url.startsWith("https://") || url.startsWith("geo:"))) return;
        act.runOnUiThread(() -> {
            try {
                act.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            } catch (Exception e) {
                Toast.makeText(act, "Keine passende App gefunden", Toast.LENGTH_SHORT).show();
            }
        });
    }

    /** Google Map Tiles API: Sitzung anlegen (eigener API-Schlüssel des Nutzers). */
    @JavascriptInterface
    public String googleSession(String key, String body) {
        java.net.HttpURLConnection con = null;
        try {
            String url = "https://tile.googleapis.com/v1/createSession?key=" + java.net.URLEncoder.encode(key, "UTF-8");
            con = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
            con.setRequestMethod("POST");
            con.setConnectTimeout(8000);
            con.setReadTimeout(10000);
            con.setDoOutput(true);
            con.setRequestProperty("Content-Type", "application/json");
            try (java.io.OutputStream o = con.getOutputStream()) { o.write(body.getBytes(StandardCharsets.UTF_8)); }
            int code = con.getResponseCode();
            java.io.InputStream in = code < 400 ? con.getInputStream() : con.getErrorStream();
            if (in == null) return "{\"error\":\"HTTP " + code + "\"}";
            try (java.io.BufferedReader r = new java.io.BufferedReader(new java.io.InputStreamReader(in, StandardCharsets.UTF_8))) {
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = r.readLine()) != null) sb.append(line);
                return code < 400 ? sb.toString() : "{\"error\":\"HTTP " + code + "\",\"detail\":" + JSONObject.quote(sb.toString()) + "}";
            }
        } catch (Exception e) {
            return "{\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
        } finally {
            if (con != null) con.disconnect();
        }
    }

    @JavascriptInterface
    public void exitApp() { act.runOnUiThread(act::shutdownApp); }

    // ---------------------------------------------------------------- Hilfen

    private static String stamp() {
        return new java.text.SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(new java.util.Date());
    }

    /** Horizontales/vertikales Sichtfeld der Hauptkamera (Querformat), Grad. */
    private float[] cameraFov() {
        try {
            CameraManager cm = (CameraManager) act.getSystemService(Context.CAMERA_SERVICE);
            for (String id : cm.getCameraIdList()) {
                CameraCharacteristics c = cm.getCameraCharacteristics(id);
                Integer f = c.get(CameraCharacteristics.LENS_FACING);
                if (f == null || f != CameraCharacteristics.LENS_FACING_BACK) continue;
                float[] fl = c.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
                SizeF s = c.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE);
                if (fl == null || fl.length == 0 || s == null) break;
                float w = Math.max(s.getWidth(), s.getHeight());
                float hgt = Math.min(s.getWidth(), s.getHeight());
                float hf = (float) Math.toDegrees(2 * Math.atan(w / (2 * fl[0])));
                float vf = (float) Math.toDegrees(2 * Math.atan(hgt / (2 * fl[0])));
                return new float[]{hf, vf};
            }
        } catch (Exception ignored) { }
        return new float[]{66f, 51f};
    }
}
