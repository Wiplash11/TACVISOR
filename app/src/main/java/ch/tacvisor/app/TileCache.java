package ch.tacvisor.app;

import android.content.Context;
import android.net.Uri;
import android.util.Log;
import android.webkit.WebResourceResponse;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.Map;

/**
 * Kartenkacheln: jede angezeigte Kachel wird auf dem Gerät gespeichert. Ohne Netz
 * kommt die Karte aus dem Speicher. Gebiete können vorab heruntergeladen werden.
 */
final class TileCache {

    private static final String UA = "TacVisor/1.1 (Android; private use)";

    // Fortschritt Vorab-Download
    static volatile boolean pfRunning = false;
    static volatile boolean pfCancel = false;
    static volatile int pfTotal = 0, pfDone = 0, pfFail = 0;

    static boolean handles(String host) {
        if (host == null) return false;
        return host.equals("wmts.geo.admin.ch")
                || host.endsWith("tile.opentopomap.org")
                || host.equals("tile.openstreetmap.org");
    }

    private static File root(Context c) { return new File(c.getFilesDir(), "tiles"); }

    static File fileFor(Context c, Uri u) {
        String host = u.getHost() == null ? "x" : u.getHost().replaceFirst("^[abc]\\.", "");
        String key = (host + u.getPath()).replaceAll("[^A-Za-z0-9._/-]", "_");
        return new File(root(c), key);
    }

    static WebResourceResponse get(Context c, Uri u) {
        Map<String, String> hdr = new HashMap<>();
        hdr.put("Cache-Control", "max-age=86400");
        hdr.put("Access-Control-Allow-Origin", "*");
        String mime = u.getPath() != null && u.getPath().endsWith(".png") ? "image/png" : "image/jpeg";
        File f = fileFor(c, u);
        try {
            if (f.exists() && f.length() > 0) {
                return new WebResourceResponse(mime, null, 200, "OK", hdr, new FileInputStream(f));
            }
            byte[] data = download(u.toString());
            if (data != null) {
                save(f, data);
                return new WebResourceResponse(mime, null, 200, "OK", hdr, new ByteArrayInputStream(data));
            }
        } catch (Exception e) {
            Log.w("TacVisorTiles", "tile", e);
        }
        return new WebResourceResponse("text/plain", "utf-8", 404, "Offline", hdr, new ByteArrayInputStream(new byte[0]));
    }

    static byte[] download(String url) {
        HttpURLConnection con = null;
        try {
            con = (HttpURLConnection) new URL(url).openConnection();
            con.setConnectTimeout(6000);
            con.setReadTimeout(10000);
            con.setRequestProperty("User-Agent", UA);
            if (con.getResponseCode() != 200) return null;
            try (InputStream in = con.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                byte[] d = out.toByteArray();
                return d.length > 0 ? d : null;
            }
        } catch (Exception e) {
            return null;
        } finally {
            if (con != null) con.disconnect();
        }
    }

    private static void save(File f, byte[] d) {
        try {
            File dir = f.getParentFile();
            if (dir != null && !dir.exists()) //noinspection ResultOfMethodCallIgnored
                dir.mkdirs();
            File tmp = new File(f.getPath() + ".tmp" + Thread.currentThread().getId());
            try (FileOutputStream o = new FileOutputStream(tmp)) { o.write(d); }
            //noinspection ResultOfMethodCallIgnored
            tmp.renameTo(f);
        } catch (Exception e) {
            Log.w("TacVisorTiles", "save", e);
        }
    }

    /** Lädt eine Liste von Kachel-URLs im Hintergrund (nur, was noch fehlt). */
    static void prefetch(Context c, String jsonUrls) {
        if (pfRunning) return;
        final JSONArray arr;
        try { arr = new JSONArray(jsonUrls); } catch (Exception e) { return; }
        pfRunning = true; pfCancel = false;
        pfTotal = arr.length(); pfDone = 0; pfFail = 0;
        final Context app = c.getApplicationContext();
        new Thread(() -> {
            try {
                for (int i = 0; i < arr.length() && !pfCancel; i++) {
                    String url = arr.optString(i);
                    Uri u = Uri.parse(url);
                    if (!handles(u.getHost())) { pfDone++; continue; }
                    File f = fileFor(app, u);
                    if (!(f.exists() && f.length() > 0)) {
                        byte[] d = download(url);
                        if (d != null) save(f, d); else pfFail++;
                        try { Thread.sleep(15); } catch (InterruptedException ignored) { }
                    }
                    pfDone++;
                }
            } finally {
                pfRunning = false;
            }
        }, "TacVisorPrefetch").start();
    }

    static String status(Context c) {
        JSONObject o = new JSONObject();
        try {
            o.put("running", pfRunning);
            o.put("total", pfTotal);
            o.put("done", pfDone);
            o.put("fail", pfFail);
        } catch (Exception ignored) { }
        return o.toString();
    }

    static long sizeBytes(Context c) { return size(root(c)); }

    private static long size(File f) {
        if (f == null || !f.exists()) return 0;
        if (f.isFile()) return f.length();
        long s = 0;
        File[] l = f.listFiles();
        if (l != null) for (File x : l) s += size(x);
        return s;
    }

    static void clear(Context c) { del(root(c)); }

    private static void del(File f) {
        if (f == null || !f.exists()) return;
        File[] l = f.listFiles();
        if (l != null) for (File x : l) del(x);
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }
}
