package ch.tacvisor.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

import java.util.Locale;

/**
 * Vordergrunddienst: hält GNSS/Track am Leben (auch bei ausgeschaltetem Bildschirm)
 * und enthält den nativen Teil des Agenten (Watchdog für den Positionsempfänger).
 */
public class VisorService extends Service {

    public static volatile boolean running = false;
    private static final String CH = "tacvisor";
    private static final int NID = 7;

    private final Handler h = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wake;
    private long lastRestart = 0;

    public static void start(Context c) {
        try {
            Intent i = new Intent(c, VisorService.class);
            c.startForegroundService(i);
        } catch (Exception e) {
            Log.w("TacVisorSvc", "start", e);
        }
    }

    public static void stop(Context c) {
        try { c.stopService(new Intent(c, VisorService.class)); } catch (Exception ignored) { }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        NotificationChannel ch = new NotificationChannel(CH, "TacVisor aktiv", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("Agent hält GPS, Kompass und Track aktiv");
        nm.createNotificationChannel(ch);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SensorHub hub = SensorHub.get(this);
        if (!hub.hasLocationPermission()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NID, build("Agent aktiv – Sensoren werden überwacht"),
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } else {
                startForeground(NID, build("Agent aktiv – Sensoren werden überwacht"));
            }
        } catch (Exception e) {
            Log.w("TacVisorSvc", "startForeground", e);
            stopSelf();
            return START_NOT_STICKY;
        }
        running = true;
        hub.start();
        h.removeCallbacks(tick);
        h.postDelayed(tick, 5000);
        return START_STICKY;
    }

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            SensorHub hub = SensorHub.get(VisorService.this);
            // --- Nativer Watchdog: Positionsempfänger neu starten, wenn Fix > 30 s alt
            long age = hub.fixAgeMs();
            long now = System.currentTimeMillis();
            if ((age < 0 || age > 30000) && now - lastRestart > 45000) {
                lastRestart = now;
                hub.restartLocation();
            }
            // --- WakeLock nur während Track-Aufzeichnung
            if (hub.isTracking()) acquireWake(); else releaseWake();
            // --- Benachrichtigung aktualisieren
            String txt;
            if (hub.isTracking()) {
                txt = String.format(Locale.GERMAN, "Track läuft: %.2f km · %d Punkte",
                        hub.trackDistance() / 1000.0, hub.trackSize());
            } else {
                txt = age >= 0 && age < 30000 ? "Agent aktiv – GPS-Fix vorhanden" : "Agent aktiv – suche GPS-Fix …";
            }
            try {
                NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                nm.notify(NID, build(txt));
            } catch (Exception ignored) { }
            h.postDelayed(this, 15000);
        }
    };

    private Notification build(String text) {
        Intent open = new Intent(this, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(this, CH)
                .setSmallIcon(R.drawable.ic_fg)
                .setContentTitle("TacVisor")
                .setContentText(text)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(pi)
                .build();
    }

    private void acquireWake() {
        if (wake != null && wake.isHeld()) return;
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TacVisor:track");
        wake.setReferenceCounted(false);
        wake.acquire(6 * 60 * 60 * 1000L);
    }

    private void releaseWake() {
        if (wake != null && wake.isHeld()) wake.release();
    }

    @Override
    public void onDestroy() {
        running = false;
        h.removeCallbacks(tick);
        releaseWake();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
