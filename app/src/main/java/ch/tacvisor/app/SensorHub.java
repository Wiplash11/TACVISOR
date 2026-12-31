package ch.tacvisor.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.hardware.GeomagneticField;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.GnssStatus;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;
import java.io.FileWriter;
import java.util.ArrayList;
import java.util.List;

/**
 * Zentrale Sensor-Schicht: GNSS (GPS/Galileo/GLONASS/BeiDou), Position, Kompass,
 * IMU, Akku, Temperatur und GPS-Track. Wird vom Vordergrunddienst gehalten,
 * damit Position und Track auch bei ausgeschaltetem Bildschirm aktiv bleiben.
 */
public final class SensorHub implements LocationListener, SensorEventListener {

    private static final String TAG = "TacVisorHub";
    private static SensorHub instance;

    public static synchronized SensorHub get(Context c) {
        if (instance == null) instance = new SensorHub(c.getApplicationContext());
        return instance;
    }

    private final Context ctx;
    private final LocationManager lm;
    private final SensorManager sm;
    private final Handler main = new Handler(Looper.getMainLooper());

    private boolean sensorsOn = false;
    private boolean locationOn = false;
    private boolean locationFine = false;      // mit genauer Freigabe gestartet
    private long locationStartMs = 0;

    // Position
    private volatile Location last;
    private volatile long lastFixMs = 0;       // elapsedRealtime der letzten Position
    private volatile long lastGpsFixMs = 0;
    private volatile float lastGpsAcc = 999f;
    private volatile int rejectCount = 0;
    private volatile long fixCount = 0;
    private volatile float declination = 0f;
    private volatile int gpsRestarts = 0;

    // GNSS
    private volatile int satTotal, satUsed, gpsUsed, galUsed, gloUsed, bdsUsed;
    private volatile float cn0Avg;
    private volatile long gnssMs = 0;

    // Orientierung
    private final float[] rot = new float[9];
    private volatile float headingMag = 0f, camPitch = 0f;
    private volatile float upX = 0f, upY = 0f, upZ = 1f;
    private volatile int compassAcc = 0;
    private volatile long orientMs = 0;
    private volatile float gyroFast = 0f;
    private volatile float gyro = 0f, linAcc = 0f;
    private volatile long gyroMs = 0;
    private volatile float pressureHpa = 0f;

    // Akku / Temperatur
    private volatile int battery = -1;
    private volatile boolean charging = false;
    private volatile float battTemp = 0f;
    private long battReadMs = 0;

    // Track
    private volatile boolean tracking = false;
    private final List<double[]> track = new ArrayList<>(); // lat, lon, alt, timeMs, acc
    private volatile double trackDist = 0;
    private volatile long trackStartMs = 0;
    private final File trackFile;

    private SensorHub(Context c) {
        ctx = c;
        lm = (LocationManager) c.getSystemService(Context.LOCATION_SERVICE);
        sm = (SensorManager) c.getSystemService(Context.SENSOR_SERVICE);
        trackFile = new File(c.getFilesDir(), "track.csv");
        loadTrack();
        tracking = c.getSharedPreferences("tv", 0).getBoolean("tracking", false);
    }

    // ------------------------------------------------------------ Start / Stop

    public synchronized void start() {
        main.post(() -> {
            startSensors();
            startLocation();
        });
    }

    public synchronized void stopSensors() {
        main.post(() -> {
            if (sensorsOn) {
                sm.unregisterListener(this);
                sensorsOn = false;
            }
        });
    }

    private void startSensors() {
        if (sensorsOn || sm == null) return;
        reg(Sensor.TYPE_ROTATION_VECTOR, SensorManager.SENSOR_DELAY_GAME);
        reg(Sensor.TYPE_MAGNETIC_FIELD, SensorManager.SENSOR_DELAY_UI);
        reg(Sensor.TYPE_GYROSCOPE, SensorManager.SENSOR_DELAY_UI);
        reg(Sensor.TYPE_LINEAR_ACCELERATION, SensorManager.SENSOR_DELAY_UI);
        reg(Sensor.TYPE_PRESSURE, SensorManager.SENSOR_DELAY_NORMAL);
        sensorsOn = true;
    }

    private void reg(int type, int delay) {
        Sensor s = sm.getDefaultSensor(type);
        if (s != null) sm.registerListener(this, s, delay);
    }

    public boolean hasLocationPermission() {
        return ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || ctx.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @SuppressWarnings("MissingPermission")
    private void startLocation() {
        if (lm == null || !hasLocationPermission()) return;
        boolean fine = ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        if (locationOn) {
            if (fine == locationFine) return;
            stopLocation();                    // Freigabe wurde geändert (ungefähr ↔ genau)
        }
        // GPS mit 2 Hz (hohe Genauigkeit), dazu Fused/Netz als schnelle Ergänzung
        requestProvider(LocationManager.GPS_PROVIDER, 500);
        if (Build.VERSION.SDK_INT >= 31) requestProvider(LocationManager.FUSED_PROVIDER, 1000);
        requestProvider(LocationManager.NETWORK_PROVIDER, 4000);
        try {
            lm.registerGnssStatusCallback(gnssCb, main);
        } catch (Exception e) { Log.w(TAG, "gnss", e); }
        if (last == null) useLastKnown();
        locationOn = true;
        locationFine = fine;
        locationStartMs = SystemClock.elapsedRealtime();
    }

    /** Sofort etwas anzeigen: neueste bekannte Position, mit ihrem echten Alter. */
    @SuppressWarnings("MissingPermission")
    private void useLastKnown() {
        Location best = null;
        for (String p : lm.getAllProviders()) {
            try {
                Location l = lm.getLastKnownLocation(p);
                if (l != null && (best == null || l.getElapsedRealtimeNanos() > best.getElapsedRealtimeNanos())) best = l;
            } catch (Exception ignored) { }
        }
        if (best == null) return;
        last = best;
        lastFixMs = Math.max(1, best.getElapsedRealtimeNanos() / 1000000L);
    }

    private void stopLocation() {
        try { lm.removeUpdates(this); } catch (Exception ignored) { }
        try { lm.unregisterGnssStatusCallback(gnssCb); } catch (Exception ignored) { }
        locationOn = false;
    }

    /** Ist die Standortfunktion des Handys eingeschaltet? */
    public boolean isLocationEnabled() {
        if (lm == null) return false;
        if (Build.VERSION.SDK_INT >= 28) return lm.isLocationEnabled();
        return lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
    }

    @SuppressWarnings("MissingPermission")
    private void requestProvider(String provider, long intervalMs) {
        try {
            // Auch bei ausgeschaltetem Standort anmelden: Sobald er eingeschaltet wird, kommen die Daten von selbst
            if (!lm.getAllProviders().contains(provider)) return;
            if (Build.VERSION.SDK_INT >= 31) {
                android.location.LocationRequest req = new android.location.LocationRequest.Builder(intervalMs)
                        .setQuality(android.location.LocationRequest.QUALITY_HIGH_ACCURACY)
                        .setMinUpdateIntervalMillis(Math.max(250, intervalMs / 2))
                        .setMinUpdateDistanceMeters(0f)
                        .build();
                lm.requestLocationUpdates(provider, req, ctx.getMainExecutor(), this);
            } else {
                lm.requestLocationUpdates(provider, intervalMs, 0f, this, Looper.getMainLooper());
            }
        } catch (Exception e) { Log.w(TAG, "provider " + provider, e); }
    }

    /**
     * Vom Agenten aufgerufen, wenn der Fix fehlt. Startet nur neu, wenn der Empfänger wirklich steht:
     * Der erste Fix kann ohne Hilfsdaten Minuten dauern, und jeder Neustart beginnt die Suche von vorn.
     */
    public void restartLocation() {
        main.post(() -> {
            long now = SystemClock.elapsedRealtime();
            boolean searching = gnssMs > 0 && now - gnssMs < 15000;
            if (locationOn && (!isLocationEnabled() || now - locationStartMs < (searching ? 300000 : 60000))) return;
            stopLocation();
            gpsRestarts++;
            startLocation();
        });
    }

    public void restartSensors() {
        main.post(() -> {
            try { sm.unregisterListener(this); } catch (Exception ignored) { }
            sensorsOn = false;
            startSensors();
        });
    }

    private final GnssStatus.Callback gnssCb = new GnssStatus.Callback() {
        @Override
        public void onSatelliteStatusChanged(GnssStatus s) {
            int n = s.getSatelliteCount();
            int used = 0, gps = 0, gal = 0, glo = 0, bds = 0;
            float cn = 0; int cnN = 0;
            for (int i = 0; i < n; i++) {
                if (!s.usedInFix(i)) continue;
                used++;
                switch (s.getConstellationType(i)) {
                    case GnssStatus.CONSTELLATION_GPS: gps++; break;
                    case GnssStatus.CONSTELLATION_GALILEO: gal++; break;
                    case GnssStatus.CONSTELLATION_GLONASS: glo++; break;
                    case GnssStatus.CONSTELLATION_BEIDOU: bds++; break;
                    default: break;
                }
                cn += s.getCn0DbHz(i); cnN++;
            }
            satTotal = n; satUsed = used; gpsUsed = gps; galUsed = gal; gloUsed = glo; bdsUsed = bds;
            cn0Avg = cnN > 0 ? cn / cnN : 0;
            gnssMs = SystemClock.elapsedRealtime();
        }
    };

    // ------------------------------------------------------------ Location

    @Override
    public void onLocationChanged(Location l) {
        if (l == null) return;
        long now = SystemClock.elapsedRealtime();
        boolean isGps = LocationManager.GPS_PROVIDER.equals(l.getProvider());
        float acc = l.hasAccuracy() ? l.getAccuracy() : 999f;
        if (isGps) { lastGpsFixMs = now; lastGpsAcc = acc; }
        // Beste Quelle wählen: GPS bevorzugt; Fused/Netz nur, wenn GPS schweigt (4 s)
        // oder deutlich genauer ist (z. B. in Gebäuden / Strassenschluchten).
        if (!isGps && now - lastGpsFixMs < 4000 && acc > lastGpsAcc * 0.7f) return;
        // Ausreisser verwerfen: Sprung, der physikalisch nicht möglich ist
        Location p = last;
        if (p != null && lastFixMs > 0) {
            double dt = Math.max(0.2, (now - lastFixMs) / 1000.0);
            double d = p.distanceTo(l);
            double allowed = 70 * dt + acc + (p.hasAccuracy() ? p.getAccuracy() : 0) + 15;
            if (d > allowed && acc > 8 && rejectCount < 3) { rejectCount++; return; }
        }
        rejectCount = 0;
        last = l;
        lastFixMs = now;
        fixCount++;
        try {
            GeomagneticField gf = new GeomagneticField((float) l.getLatitude(), (float) l.getLongitude(),
                    (float) l.getAltitude(), System.currentTimeMillis());
            declination = gf.getDeclination();
        } catch (Exception ignored) { }
        if (tracking && acc < 35) addTrackPoint(l);
    }

    @SuppressWarnings("deprecation")
    @Override public void onStatusChanged(String provider, int status, Bundle extras) { }
    @Override public void onProviderEnabled(String provider) { if (!locationOn) startLocation(); }
    @Override public void onProviderDisabled(String provider) { }

    // ------------------------------------------------------------ Sensoren

    @Override
    public void onSensorChanged(SensorEvent e) {
        switch (e.sensor.getType()) {
            case Sensor.TYPE_ROTATION_VECTOR: {
                SensorManager.getRotationMatrixFromVector(rot, e.values);
                // Kamera blickt entlang -Z des Geräts. Weltvektor = R * (0,0,-1)
                float vx = -rot[2], vy = -rot[5], vz = -rot[8];
                double h = Math.toDegrees(Math.atan2(vx, vy));
                if (h < 0) h += 360;
                headingMag = (float) h;
                camPitch = (float) Math.toDegrees(Math.asin(Math.max(-1, Math.min(1, vz))));
                upX = rot[6]; upY = rot[7]; upZ = rot[8];
                orientMs = SystemClock.elapsedRealtime();
                break;
            }
            case Sensor.TYPE_MAGNETIC_FIELD:
                compassAcc = e.accuracy;
                break;
            case Sensor.TYPE_GYROSCOPE: {
                float m = (float) Math.sqrt(e.values[0] * e.values[0] + e.values[1] * e.values[1] + e.values[2] * e.values[2]);
                gyro = gyro * 0.85f + m * 0.15f;
                gyroFast = gyroFast * 0.4f + m * 0.6f;   // reagiert sofort auf Schwenks
                gyroMs = SystemClock.elapsedRealtime();
                break;
            }
            case Sensor.TYPE_LINEAR_ACCELERATION: {
                float m = (float) Math.sqrt(e.values[0] * e.values[0] + e.values[1] * e.values[1] + e.values[2] * e.values[2]);
                linAcc = linAcc * 0.9f + m * 0.1f;
                break;
            }
            case Sensor.TYPE_PRESSURE:
                pressureHpa = e.values[0];
                break;
            default: break;
        }
    }

    @Override
    public void onAccuracyChanged(Sensor s, int accuracy) {
        if (s.getType() == Sensor.TYPE_MAGNETIC_FIELD) compassAcc = accuracy;
    }

    // ------------------------------------------------------------ Akku

    private void readBattery() {
        long now = SystemClock.elapsedRealtime();
        if (now - battReadMs < 10000 && battery >= 0) return;
        battReadMs = now;
        try {
            Intent b = ctx.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (b != null) {
                int lvl = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                int sc = b.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
                battery = lvl >= 0 ? Math.round(lvl * 100f / sc) : -1;
                int st = b.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
                charging = st == BatteryManager.BATTERY_STATUS_CHARGING || st == BatteryManager.BATTERY_STATUS_FULL;
                battTemp = b.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) / 10f;
            }
        } catch (Exception ignored) { }
    }

    private int thermal() {
        if (Build.VERSION.SDK_INT >= 29) {
            try {
                PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                return pm.getCurrentThermalStatus();
            } catch (Exception ignored) { }
        }
        return 0;
    }

    // ------------------------------------------------------------ Track

    public synchronized void setTracking(boolean on) {
        tracking = on;
        ctx.getSharedPreferences("tv", 0).edit().putBoolean("tracking", on).apply();
        if (on && trackStartMs == 0) trackStartMs = System.currentTimeMillis();
    }

    public boolean isTracking() { return tracking; }

    private synchronized void addTrackPoint(Location l) {
        double[] p = {l.getLatitude(), l.getLongitude(), l.getAltitude(), System.currentTimeMillis(), l.getAccuracy()};
        if (!track.isEmpty()) {
            double[] q = track.get(track.size() - 1);
            double d = dist(q[0], q[1], p[0], p[1]);
            if (d < Math.max(3, l.getAccuracy() * 0.5) && p[3] - q[3] < 15000) return;
            trackDist += d;
        } else if (trackStartMs == 0) {
            trackStartMs = (long) p[3];
        }
        track.add(p);
        try (FileWriter w = new FileWriter(trackFile, true)) {
            w.write(p[0] + "," + p[1] + "," + p[2] + "," + (long) p[3] + "," + p[4] + "\n");
        } catch (Exception e) { Log.w(TAG, "track write", e); }
    }

    private synchronized void loadTrack() {
        track.clear();
        trackDist = 0;
        if (!trackFile.exists()) return;
        try (BufferedReader r = new BufferedReader(new FileReader(trackFile))) {
            String line;
            while ((line = r.readLine()) != null) {
                String[] s = line.split(",");
                if (s.length < 5) continue;
                double[] p = {Double.parseDouble(s[0]), Double.parseDouble(s[1]), Double.parseDouble(s[2]),
                        Double.parseDouble(s[3]), Double.parseDouble(s[4])};
                if (!track.isEmpty()) {
                    double[] q = track.get(track.size() - 1);
                    trackDist += dist(q[0], q[1], p[0], p[1]);
                }
                track.add(p);
            }
            if (!track.isEmpty()) trackStartMs = (long) track.get(0)[3];
        } catch (Exception e) { Log.w(TAG, "track read", e); }
    }

    public synchronized void clearTrack() {
        track.clear();
        trackDist = 0;
        trackStartMs = tracking ? System.currentTimeMillis() : 0;
        //noinspection ResultOfMethodCallIgnored
        trackFile.delete();
    }

    public synchronized String trackJson(int from) {
        JSONArray a = new JSONArray();
        try {
            for (int i = Math.max(0, from); i < track.size(); i++) {
                double[] p = track.get(i);
                JSONArray x = new JSONArray();
                x.put(p[0]); x.put(p[1]); x.put(Math.round(p[2] * 10) / 10.0); x.put((long) p[3]);
                a.put(x);
            }
        } catch (Exception ignored) { }
        return a.toString();
    }

    public double trackDistance() { return trackDist; }
    public int trackSize() { return track.size(); }

    public static double dist(double la1, double lo1, double la2, double lo2) {
        double r = 6371000, p1 = Math.toRadians(la1), p2 = Math.toRadians(la2);
        double dp = p2 - p1, dl = Math.toRadians(lo2 - lo1);
        double a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
        return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    public long fixAgeMs() {
        return lastFixMs == 0 ? -1 : SystemClock.elapsedRealtime() - lastFixMs;
    }

    // ------------------------------------------------------------ Zustand als JSON

    public String stateJson() {
        readBattery();
        long now = SystemClock.elapsedRealtime();
        JSONObject o = new JSONObject();
        try {
            Location l = last;
            o.put("perm", hasLocationPermission());
            o.put("gpsOn", isLocationEnabled());
            if (l != null) {
                o.put("lat", l.getLatitude());
                o.put("lon", l.getLongitude());
                o.put("alt", l.hasAltitude() ? l.getAltitude() : JSONObject.NULL);
                o.put("acc", l.hasAccuracy() ? l.getAccuracy() : JSONObject.NULL);
                o.put("spd", l.hasSpeed() ? l.getSpeed() : JSONObject.NULL);
                o.put("brg", l.hasBearing() ? l.getBearing() : JSONObject.NULL);
                o.put("prov", l.getProvider());
            }
            o.put("fixAge", lastFixMs == 0 ? -1 : now - lastFixMs);
            o.put("fixN", fixCount);
            if (l != null) o.put("fixT", l.getTime());
            o.put("gnssAge", gnssMs == 0 ? -1 : now - gnssMs);
            o.put("satTotal", satTotal);
            o.put("satUsed", satUsed);
            o.put("gps", gpsUsed);
            o.put("gal", galUsed);
            o.put("glo", gloUsed);
            o.put("bds", bdsUsed);
            o.put("cn0", Math.round(cn0Avg * 10) / 10.0);
            o.put("headMag", headingMag);
            o.put("decl", declination);
            o.put("pitch", camPitch);
            o.put("upX", upX); o.put("upY", upY); o.put("upZ", upZ);
            o.put("compAcc", compassAcc);
            o.put("orientAge", orientMs == 0 ? -1 : now - orientMs);
            o.put("gyro", gyro);
            o.put("gyroF", gyroFast);
            o.put("gyroAge", gyroMs == 0 ? -1 : now - gyroMs);
            o.put("lin", linAcc);
            o.put("hpa", pressureHpa);
            o.put("bat", battery);
            o.put("chg", charging);
            o.put("bTemp", battTemp);
            o.put("thermal", thermal());
            o.put("trk", tracking);
            o.put("trkN", track.size());
            o.put("trkDist", Math.round(trackDist));
            o.put("trkStart", trackStartMs);
            o.put("gpsRestarts", gpsRestarts);
            o.put("sensorsOn", sensorsOn);
            o.put("svc", VisorService.running);
        } catch (Exception ignored) { }
        return o.toString();
    }
}
