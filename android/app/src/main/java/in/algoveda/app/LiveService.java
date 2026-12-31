package in.algoveda.app;

import android.app.Notification;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;

/** "Instant alerts": checks every minute in market hours and every quarter hour otherwise. */
public class LiveService extends Service {
    private HandlerThread thread;
    private Handler handler;
    private PowerManager.WakeLock awake;

    private final Runnable round = new Runnable() {
        @Override
        public void run() {
            boolean open = Alerts.marketHours(getApplicationContext());
            // the phone may doze between checks; it is held awake only while the market is open
            if (open) awake.acquire(3 * 60 * 1000L);
            else if (awake.isHeld()) awake.release();
            Alerts.check(getApplicationContext());
            handler.postDelayed(this, open ? 60000 : 15 * 60000);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        awake = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "algoveda:alerts");
        awake.setReferenceCounted(false);
        thread = new HandlerThread("alerts");
        thread.start();
        handler = new Handler(thread.getLooper());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Alerts.channels(this);
        boolean hi = Alerts.hindi(this);
        Notification n = Alerts.builder(this, Alerts.QUIET).setContentTitle(hi ? "Algoveda नज़र रख रहा है" : "Algoveda is watching")
                .setContentText(hi ? "बाज़ार के समय हर मिनट" : "Every minute in market hours").setContentIntent(Alerts.openApp(this, null)).setOngoing(true).build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(1, n);
        handler.removeCallbacks(round);
        handler.post(round);
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(round);
        thread.quitSafely();
        if (awake.isHeld()) awake.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
