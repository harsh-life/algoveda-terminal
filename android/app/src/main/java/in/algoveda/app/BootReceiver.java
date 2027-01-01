package in.algoveda.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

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
        if (Intent.ACTION_BOOT_COMPLETED.equals(what) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(what)) Alerts.apply(context);
    }
}
