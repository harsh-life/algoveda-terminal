package in.algoveda.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Takes up checking again after the phone restarts or the app is updated. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String what = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(what) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(what)) Alerts.apply(context);
    }
}
