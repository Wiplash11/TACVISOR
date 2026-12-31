package ch.tacvisor.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import com.google.android.gms.common.api.ResolvableApiException;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.LocationSettingsRequest;
import com.google.android.gms.location.Priority;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Hauptbildschirm: Vollbild-WebView mit dem HUD (assets/web). Die Seite wird über
 * eine sichere https-Adresse aus den App-Assets geladen, damit Kamera und WASM-KI laufen.
 */
public class MainActivity extends Activity {

    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/web/index.html";
    private static final int REQ = 42;
    private static final int REQ_LOCATION = 43;

    private FrameLayout root;
    private WebView web;
    private Bridge bridge;
    private boolean asking = false;          // Berechtigungs-Abfrage ist offen
    private boolean locationOffered = false; // pro Start nur einmal fragen

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Window w = getWindow();
        w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = w.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            w.setAttributes(lp);
        }
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        setContentView(root);
        immersive();

        bridge = new Bridge(this);
        createWebView();
        askPermissions();
    }

    // ------------------------------------------------------------------ WebView

    void createWebView() {
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setTextZoom(100);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (u == null) return null;
                if (HOST.equals(u.getHost())) return asset(u.getPath());
                if (TileCache.handles(u.getHost())) return TileCache.get(MainActivity.this, u);
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                // eingebettete Karten (Google Maps) in Unterrahmen erlauben, Hauptseite bleibt das HUD
                if (!r.isForMainFrame()) return false;
                return u == null || !HOST.equals(u.getHost());
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                // Agent: abgestürzte Oberfläche sofort neu aufbauen
                Log.w("TacVisor", "Renderer weg – baue neu auf");
                runOnUiThread(MainActivity.this::recreateWebView);
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest req) {
                runOnUiThread(() -> {
                    List<String> ok = new ArrayList<>();
                    for (String res : req.getResources()) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res) && bridge.hasCamera()) ok.add(res);
                    }
                    if (ok.isEmpty()) req.deny();
                    else req.grant(ok.toArray(new String[0]));
                });
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.d("TacVisorJS", m.message() + " @" + m.sourceId() + ":" + m.lineNumber());
                return true;
            }
        });

        try { android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(web, true); } catch (Exception ignored) { }
        web.addJavascriptInterface(bridge, "Native");
        root.addView(web, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        web.loadUrl(START);
    }

    void recreateWebView() {
        try {
            if (web != null) {
                root.removeView(web);
                web.destroy();
            }
        } catch (Exception ignored) { }
        createWebView();
    }

    private WebResourceResponse asset(String path) {
        if (path == null) path = "/";
        if (path.startsWith("/")) path = path.substring(1);
        if (path.isEmpty() || path.endsWith("/")) path = path + "index.html";
        Map<String, String> hdr = new HashMap<>();
        hdr.put("Access-Control-Allow-Origin", "*");
        hdr.put("Cache-Control", "no-cache");
        try {
            AssetManager am = getAssets();
            InputStream in = am.open(path, AssetManager.ACCESS_STREAMING);
            String mime = mime(path);
            String enc = mime.startsWith("text/") || mime.contains("javascript") || mime.contains("json") ? "utf-8" : null;
            return new WebResourceResponse(mime, enc, 200, "OK", hdr, in);
        } catch (Exception e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", hdr,
                    new ByteArrayInputStream(new byte[0]));
        }
    }

    private static String mime(String p) {
        String l = p.toLowerCase();
        if (l.endsWith(".html")) return "text/html";
        if (l.endsWith(".js") || l.endsWith(".mjs")) return "text/javascript";
        if (l.endsWith(".css")) return "text/css";
        if (l.endsWith(".wasm")) return "application/wasm";
        if (l.endsWith(".json")) return "application/json";
        if (l.endsWith(".png")) return "image/png";
        if (l.endsWith(".jpg") || l.endsWith(".jpeg")) return "image/jpeg";
        if (l.endsWith(".svg")) return "image/svg+xml";
        if (l.endsWith(".woff2")) return "font/woff2";
        if (l.endsWith(".woff")) return "font/woff";
        return "application/octet-stream";
    }

    // ------------------------------------------------------------------ Berechtigungen

    void askPermissions() {
        if (asking) return;                    // Android zeigt nur eine Abfrage gleichzeitig
        List<String> need = new ArrayList<>();
        need.add(Manifest.permission.CAMERA);
        need.add(Manifest.permission.ACCESS_FINE_LOCATION);
        need.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        if (Build.VERSION.SDK_INT >= 33) need.add(Manifest.permission.POST_NOTIFICATIONS);
        if (Build.VERSION.SDK_INT <= 28) need.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
        List<String> missing = new ArrayList<>();
        for (String p : need) if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) missing.add(p);
        if (missing.isEmpty()) {
            onPermissionsReady();
        } else {
            asking = true;
            requestPermissions(missing.toArray(new String[0]), REQ);
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        super.onRequestPermissionsResult(code, perms, res);
        if (code != REQ) return;
        asking = false;
        onPermissionsReady();
    }

    private void onPermissionsReady() {
        SensorHub hub = SensorHub.get(this);
        hub.start();
        if (hub.hasLocationPermission()) { VisorService.start(this); offerLocation(); }
        if (web != null) web.evaluateJavascript("window.TV && TV.onPermissions && TV.onPermissions()", null);
    }

    /**
     * Standort erlaubt, aber am Handy ausgeschaltet: Android-Abfrage "Standort einschalten?" zeigen.
     * Selbst einschalten darf eine App den Standort nicht.
     */
    private void offerLocation() {
        if (locationOffered || SensorHub.get(this).isLocationEnabled()) return;
        locationOffered = true;
        LocationRequest req = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 1000).build();
        LocationServices.getSettingsClient(this)
                .checkLocationSettings(new LocationSettingsRequest.Builder().addLocationRequest(req).setAlwaysShow(true).build())
                .addOnFailureListener(this, e -> {
                    try {
                        if (e instanceof ResolvableApiException) ((ResolvableApiException) e).startResolutionForResult(this, REQ_LOCATION);
                        else startActivity(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS));   // ohne Google-Dienste
                    } catch (Exception x) { Log.w("TacVisor", "Standort-Abfrage", x); }
                });
    }

    // ------------------------------------------------------------------ Lebenszyklus

    @SuppressWarnings("deprecation")
    private void immersive() {
        View d = getWindow().getDecorView();
        d.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) immersive();
    }

    @Override
    protected void onResume() {
        super.onResume();
        immersive();
        SensorHub.get(this).start();
        if (web != null) {
            web.onResume();
            web.evaluateJavascript("window.TV && TV.onResume && TV.onResume()", null);
        }
    }

    @Override
    protected void onPause() {
        if (web != null) web.evaluateJavascript("window.TV && TV.onPause && TV.onPause()", null);
        super.onPause();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web == null) { super.onBackPressed(); return; }
        web.evaluateJavascript("window.TV && TV.back ? TV.back() : false", v -> {
            if (!"true".equals(v)) moveTaskToBack(true);
        });
    }

    void shutdownApp() {
        SensorHub hub = SensorHub.get(this);
        if (!hub.isTracking()) VisorService.stop(this);
        finishAndRemoveTask();
    }

    @Override
    protected void onDestroy() {
        SensorHub hub = SensorHub.get(this);
        if (!hub.isTracking()) {
            VisorService.stop(this);
            hub.stopSensors();
        }
        if (bridge != null) bridge.shutdown();
        if (web != null) {
            root.removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
