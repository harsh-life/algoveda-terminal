package in.algoveda.app;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

/** Keeps the computer's work going: the dashboard and the day's jobs, with the screen off. */
public class EngineService extends Service {
    private volatile boolean wanted;
    private volatile Process running;
    private PowerManager.WakeLock awake;
    private Thread keeper;

    static void set(Context c, boolean on) {
        Engine.store(c).edit().putBoolean("on", on).commit();
        Intent service = new Intent(c, EngineService.class);
        try {
            if (!on) c.stopService(service);
            else if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(service);
            else c.startService(service);
        } catch (Exception notNow) {
            // Android refuses to start it from the background at some moments; opening the app starts it
        }
    }

    static void resume(Context c) {
        if (Engine.store(c).getBoolean("on", false) && Engine.installed(c)) set(c, true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Alerts.channels(this);
        boolean hi = Alerts.hindi(this);
        Notification n = Alerts.builder(this, Alerts.QUIET).setContentTitle(hi ? "इस फ़ोन पर Algoveda चल रहा है" : "Algoveda is running on this phone")
                .setContentText(hi ? "रोज़ के काम तय समय पर" : "The day's jobs run at their times").setContentIntent(Alerts.openApp(this, null)).setOngoing(true).build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(2, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(2, n);
        if (keeper == null) {
            wanted = true;
            awake = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "algoveda:computer");
            awake.setReferenceCounted(false);
            awake.acquire();
            keeper = new Thread(this::keep);
            keeper.start();
        }
        return START_STICKY;
    }

    private void keep() {
        while (wanted) {
            try {
                running = Engine.start(this, "exec node --import tsx engine/scheduler.mjs");
                File log = new File(Engine.data(this), "logs/phone.log");
                try (InputStream in = running.getInputStream(); OutputStream out = new FileOutputStream(log)) {
                    byte[] piece = new byte[8192];
                    long written = 0;
                    for (int n; (n = in.read(piece)) > 0; ) {
                        if (written < 5000000) out.write(piece, 0, n);
                        written += n;
                    }
                }
                running.waitFor();
            } catch (Exception stopped) {
                Engine.trouble = String.valueOf(stopped.getMessage());
            }
            try {
                if (wanted) Thread.sleep(30000);
            } catch (InterruptedException over) {
                return;
            }
        }
    }

    @Override
    public void onDestroy() {
        wanted = false;
        if (running != null) running.destroy();
        if (keeper != null) keeper.interrupt();
        if (awake != null && awake.isHeld()) awake.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
