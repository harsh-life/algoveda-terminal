package in.algoveda.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

/** Takes up checking again after the phone restarts or the app is updated. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String what = intent.getAction();
        // used by the build's phone test only (the receiver is not open to other apps)
        if ("in.algoveda.app.SELFTEST".equals(what)) {
            // what signing in does: a made-up session (it can reach nothing) with every kind of checking switched on
            Alerts.store(context).edit().putString("refresh", "selftest").putString("settings", "{\"instant\":true}").commit();
            Alerts.apply(context);
            PendingResult wait = goAsync();
            new Thread(() -> {
                try {
                    Log.i("Algoveda", "NSE " + Nse.call("live", "cm_get_stock_quote", "{\"symbol\":\"PNB\"}").substring(0, 80));
                } catch (Exception e) {
                    Log.i("Algoveda", "NSE failed " + e);
                }
                wait.finish();
            }).start();
        }
        // used by the engine's phone test: unpack the system it was given and run its check
        if ("in.algoveda.app.ENGINE".equals(what)) {
            Context app = context.getApplicationContext();
            new Thread(() -> {
                try {
                    long from = System.currentTimeMillis();
                    Engine.install(app, new File(app.getFilesDir(), "rootfs.tar.gz"));
                    Log.i("AlgovedaEngine", "unpacked in " + (System.currentTimeMillis() - from) / 1000 + "s");
                    from = System.currentTimeMillis();
                    Process p = Engine.start(app, "sh /opt/algoveda/engine/check.sh");
                    try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8))) {
                        for (String line; (line = r.readLine()) != null; ) Log.i("AlgovedaEngine", line);
                    }
                    Log.i("AlgovedaEngine", "exit " + p.waitFor() + " after " + (System.currentTimeMillis() - from) / 1000 + "s");
                } catch (Exception failed) {
                    Log.i("AlgovedaEngine", "exit failed " + failed);
                }
            }).start();
        }
        if (Intent.ACTION_BOOT_COMPLETED.equals(what) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(what)) {
            Alerts.apply(context);
            EngineService.resume(context);
        }
    }
}
